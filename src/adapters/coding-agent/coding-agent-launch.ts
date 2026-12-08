import type { McpServerConfig, Options } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeSDKAgent } from '@mastra/claude';
import { join } from 'node:path';
import { type CallbackWatch, missedLine } from './callback-watch.ts';
import { launchCallbacks } from './launch-callbacks.ts';
import { type LaunchPlan, stepProfile } from '../../actor-profiles/launch-plan.ts';
import { modeOptions } from '../../actor-profiles/profile-options.ts';
import type { ActorServerContext } from '../../core/process-engine/io/index.ts';
import type { ActorProfile } from '../../core/process-engine/values/index.ts';
import { FLOW_SERVER_NAME } from '../../processes/spec-flow/values/index.ts';
import type { Suspension } from '../../run-stops/named-stops.ts';
import { type ClaudeAccount, DEFAULT_ACCOUNT } from '../../machine-upkeep/agent-accounts/index.ts';
import { CLAUDE_FOLDER, accountSecretFiles, type AccountChoice } from '../agent-accounts/index.ts';
import { type ActorOutcome, type ActorStep, actorServerContext, type LaunchRun, promptedPlan, reviewsBuilder } from '../../actor-launch/actor-launch.ts';
import { type LaunchLimit, launchLimit, limitEnding } from '../../actor-launch/launch-context-limit.ts';
import { actorEnvironment } from './actor-environment.ts';
import type { ChildRecord } from './actor-processes.ts';
import { permissionGate } from './permission-gate.ts';
import { StallTimer, stalledSuspension, toolCallOf, usageLimitSuspension } from './step-watch.ts';
import type { StreamEvent } from './actor-stream.ts';
import { errorText } from '../../lib/error-text/index.ts';
import { agentTracingOptions } from '../../run-telemetry/span-meter.ts';

const REVIEWER_MODEL: Pick<Options, 'model' | 'effort'> = { model: 'opus', effort: 'high' };

export function actorModel(profile: Pick<ActorProfile, 'model' | 'effort'> | undefined, step: Pick<ActorStep, 'role' | 'noteActor'>): Pick<Options, 'model' | 'effort'> {
  if (reviewsBuilder(step)) return REVIEWER_MODEL;
  return { ...(profile?.model ? { model: profile.model } : {}), ...(profile?.effort ? { effort: profile.effort } : {}) };
}

export function accountChoice(run: Pick<LaunchRun, 'accounts' | 'policy'>, name: string): AccountChoice {
  if (run.accounts) return run.accounts(name);
  return name === DEFAULT_ACCOUNT ? { name, home: run.policy.claudeHome } : { refused: `the profile names the account ${name}, and the run knows only ${DEFAULT_ACCOUNT}` };
}

function configFolder(run: Pick<LaunchRun, 'policy'>, account: ClaudeAccount | undefined): string | undefined {
  const home = account?.home ?? run.policy.claudeHome;
  return home === join(run.policy.home, CLAUDE_FOLDER) ? undefined : home;
}

export type LaunchParts = Pick<Options, 'spawnClaudeCodeProcess' | 'canUseTool' | 'mcpServers' | 'hooks'> & { plan?: LaunchPlan | undefined; account?: ClaudeAccount | undefined };

export function actorSdkOptions(run: LaunchRun, step: ActorStep, parts: LaunchParts): Options {
  const { plan, account, ...given } = parts;
  const claudeHome = configFolder(run, account);
  const options: Options = {
    cwd: step.cwd,
    pathToClaudeCodeExecutable: run.claudePath,
    settings: { disableAllHooks: true },
    ...modeOptions(run.permissionMode?.() ?? 'ask', run.definition),
    allowedTools: [`mcp__${FLOW_SERVER_NAME}__*`],
    strictMcpConfig: true,
    includePartialMessages: true,
    env: actorEnvironment(run.env, run.specId, plan ? { names: plan.profile.environment, sshAgentSocket: plan.sshAgentSocket, claudeHome } : { claudeHome }),
    ...actorModel(plan?.profile, step),
    ...plan?.options,
    ...given,
  };
  if (step.resumeSession) options.resume = step.resumeSession;
  return options;
}

function unlistedServers(event: StreamEvent, listed: readonly string[]): string[] {
  if (event.type !== 'system' || event.subtype !== 'init' || !Array.isArray(event.mcp_servers)) return [];
  const names = (event.mcp_servers as Array<{ name?: unknown }>).map((server) => String(server.name));
  return names.filter((name) => name !== FLOW_SERVER_NAME && !listed.includes(name));
}

type Prepared = { plan: LaunchPlan; account: ClaudeAccount; permissionMinutes: number; refused?: undefined } | { plan?: undefined; refused: string };

async function prepared(run: LaunchRun, step: ActorStep, flowServer: McpServerConfig): Promise<Prepared> {
  const placed = { ...step, specId: run.specId };
  const account = accountChoice(run, stepProfile(run.policy, placed).account);
  if ('refused' in account) return { refused: account.refused };
  const policy = { ...run.policy, claudeHome: account.home };
  const placedProfile = stepProfile(policy, placed);
  const denyRead = [...new Set([...placedProfile.sandbox.denyRead, ...accountSecretFiles(account.home)])];
  const profile = { ...placedProfile, sandbox: { ...placedProfile.sandbox, denyRead } };
  const keyName = profile.credentials.sshKey;
  let sshAgentSocket: string | undefined;
  if (keyName) {
    try {
      sshAgentSocket = await run.sshAgents.start(step.owner, await run.sshKey(keyName));
    } catch (error) {
      return { refused: `the ssh agent for ${step.owner} did not start: ${errorText(error)}` };
    }
  }
  const plan = promptedPlan(policy, placed, { profile, flowServer, sshAgentSocket, permissionMode: run.permissionMode?.(), definition: run.definition });
  if ('refused' in plan) {
    if (sshAgentSocket) await run.sshAgents.stop(step.owner);
    return { refused: plan.refused };
  }
  return { plan, account, permissionMinutes: policy.permissionMinutes };
}

export async function launchCodingAgent(run: LaunchRun, step: ActorStep): Promise<ActorOutcome> {
  let sessionId = step.resumeSession ?? '';
  let child: ChildRecord | undefined;
  let launched = false;
  let ended = false;
  let watched: Suspension | undefined;
  let failedLine: string | undefined;
  let stoppedHere = false;
  const written: string[] = [];
  const abort = new AbortController();
  let limit: LaunchLimit | undefined;
  let interrupted = false;

  const baseContext = actorServerContext(run, step, () => sessionId, () => {
    stoppedHere = true;
  }, () => limit);
  const context: ActorServerContext = {
    ...baseContext,
    wrote: (actor, line) => {
      if (actor === step.noteActor) written.push(line);
      baseContext.wrote(actor, line);
    },
  };
  const flowServer = run.actorServer(context);
  const ready = await prepared(run, step, flowServer);
  if (ready.refused !== undefined) {
    await run.noteLog(step.noteActor, `run refused: launch: ${ready.refused}`);
    return { kind: 'failed', sessionId, reason: ready.refused };
  }
  const { plan, account } = ready;
  if (plan.browser) run.browsers?.add(plan.browser);
  limit = launchLimit(run, step, { account: account.name, model: plan.profile.model }, () => abort.abort());
  const callbacks = launchCallbacks({
    run,
    step,
    policy: plan.callPolicy,
    sessionId: () => sessionId,
    permissionMinutes: ready.permissionMinutes,
    mode: run.permissionMode?.() ?? 'ask',
    definition: run.definition,
    inbox: run.inbox,
    modelInputRedactor: run.checkModelInput ? run.redactor : undefined,
    handOff: limit?.guard,
    written: () => written,
  });
  const watch: CallbackWatch = callbacks.watch;

  const stall = new StallTimer(
    run.stallMinutes,
    (lastToolCall) => {
      watched ??= stalledSuspension(lastToolCall);
      abort.abort();
    },
    run.redactor,
    run.taskMinutes,
  );
  run.stallTimers.set(step.owner, stall);
  run.interrupts?.set(step.owner, () => {
    interrupted = true;
    abort.abort();
  });

  const onEvent = (event: StreamEvent) => {
    run.observeStream(step.owner, event);
    const miss = watch.streamEvent(event);
    if (miss) {
      failedLine ??= missedLine(miss);
      abort.abort();
    }
    const unlisted = unlistedServers(event, plan.profile.mcpServers);
    if (unlisted.length > 0) {
      failedLine ??= `server not in the profile: ${unlisted.join(', ')}`;
      abort.abort();
    }
    stall.seen(event);
    limit?.meter.stream(event);
    if (toolCallOf(event, run.redactor) && run.suspended()) abort.abort();
    if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') {
      sessionId = event.session_id;
      run.sessionStarted(step.owner, sessionId);
      if (child && !launched) {
        launched = true;
        run.launchLog.launched(
          { specId: run.specId, owner: `${step.owner} account=${account.name}`, runPid: process.pid, pid: child.pid, args: child.args },
          sessionId,
        );
      }
    }
    if (event.type === 'result' && launched && !ended) {
      ended = true;
      run.launchLog.ended(run.specId, sessionId, typeof event.total_cost_usd === 'number' ? event.total_cost_usd : undefined);
    }
    const usage = usageLimitSuspension(event);
    if (usage) {
      watched ??= usage;
      abort.abort();
    }
  };

  const sdkOptions = actorSdkOptions(run, step, {
    spawnClaudeCodeProcess: (options) =>
      run.processes.spawn(options, onEvent, (record) => {
        child = record;
      }),
    canUseTool: permissionGate({
      run,
      role: step.role,
      owner: step.owner,
      noteActor: step.noteActor,
      sessionId: () => sessionId,
      domains: plan.callPolicy.domains,
      answers: callbacks.answers,
    }),
    plan,
    account,
    hooks: callbacks.hooks,
  });
  const agent = new ClaudeSDKAgent({
    id: `spec-run-${step.owner}`,
    name: `${step.owner} (${step.step})`,
    description: `The ${step.owner} of spec ${run.specId}, step ${step.step}`,
    sdkOptions,
  });
  if (run.observation) agent.__registerMastra(run.observation.mastra);

  let text = '';
  let failure: string | undefined;
  const tracingContext = step.tracingContext ?? run.observation?.tracingContext;
  stall.start();
  try {
    const output = await agent.generate(step.prompt, {
      abortSignal: abort.signal,
      tracingOptions: agentTracingOptions(run.specId),
      ...(tracingContext ? { tracingContext } : {}),
    });
    text = output.text;
  } catch (error) {
    failure = errorText(error);
  } finally {
    stall.stop();
    run.stallTimers.delete(step.owner);
    run.interrupts?.delete(step.owner);
    if (launched && !ended) run.launchLog.ended(run.specId, sessionId, undefined);
    if (plan.sshAgentSocket) await run.sshAgents.stop(step.owner);
    if (plan.browser) {
      run.browsers?.delete(plan.browser);
      await plan.browser.close();
    }
  }
  if (failedLine !== undefined) {
    await run.noteLog(step.noteActor, failedLine);
    return { kind: 'failed', sessionId, reason: failedLine };
  }
  if (watched) await run.suspend(step.noteActor, watched);
  const suspension = run.suspended();
  const cutShort = watched !== undefined || stoppedHere || failure !== undefined || abort.signal.aborted;
  if (suspension && cutShort) return { kind: 'suspended', sessionId, suspension, text };
  if (interrupted) return { kind: 'interrupted', sessionId, text };
  const contextLimit = limitEnding(limit);
  if (contextLimit.kind !== 'none') return { kind: 'ended', sessionId, text, contextLimit };
  if (failure !== undefined) return { kind: 'failed', sessionId, reason: failure };
  return { kind: 'ended', sessionId, text };
}
