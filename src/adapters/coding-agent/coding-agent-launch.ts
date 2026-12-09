import type { McpServerConfig, Options } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeSDKAgent } from '@mastra/claude';
import { type CallbackWatch, missedLine } from './callback-watch.ts';
import { launchCallbacks } from './launch-callbacks.ts';
import type { LaunchPlan } from '#processes/spec-flow/io';
import { launchOptions, modeOptions, planOptions, type ProfileOptions } from './profile-options.ts';
import type { ToolServerContext, TurnHost, TurnRequest } from '#engine/io';
import { type AgentProfile, sandboxKindLine, subjectTraceMetadata, type TurnEnd, turnStopOf } from '#engine/values';
import {
  type ActorOutcome,
  FLOW_SERVER_NAME,
  launchedStep,
  launchLevelChanged,
  reviewsBuilder,
  SPEC_TRACE_KEY,
  stoppedTurnEnd,
  type Suspension,
} from '#processes/spec-flow/values';
import type { ClaudeAccount } from '#machine-upkeep/agent-accounts/agent-accounts.port.ts';
import { actorServerContext, type CodingAgentRun, type CodingStep, type CodingTurnLaunch } from './coding-agent-run.ts';
import { type LaunchLimit, launchLimit, limitEnding } from './launch-context-limit.ts';
import { actorEnvironment } from './actor-environment.ts';
import type { ChildRecord } from './actor-processes.ts';
import { permissionGate } from './permission-gate.ts';
import { StallTimer, stalledSuspension, toolCallOf, usageLimitSuspension } from './step-watch.ts';
import { meterStream } from './stream-meter.ts';
import type { StreamEvent } from './actor-stream.ts';
import { errorText } from '#lib/error-text';
import { withAuthorMarks } from './author-marks.ts';

const REVIEWER_MODEL: Pick<Options, 'model' | 'effort'> = { model: 'opus', effort: 'high' };

export function actorModel(profile: Pick<AgentProfile, 'model' | 'effort'> | undefined, step: Pick<CodingStep, 'role' | 'noteActor'>): Pick<Options, 'model' | 'effort'> {
  if (reviewsBuilder(step)) return REVIEWER_MODEL;
  return { ...(profile?.model ? { model: profile.model } : {}), ...(profile?.effort ? { effort: profile.effort } : {}) };
}

type RequestedLaunch = Pick<TurnRequest, 'skills' | 'launch' | 'profile'>;

type RequestedSkills = Pick<TurnRequest, 'skills'>;

export type PreparedPlan = { readonly plan: LaunchPlan<McpServerConfig>; readonly options: ProfileOptions };

export type LaunchParts = Pick<Options, 'spawnClaudeCodeProcess' | 'canUseTool' | 'mcpServers' | 'hooks'> & {
  prepared?: PreparedPlan | undefined;
  account?: ClaudeAccount | undefined;
  request?: RequestedSkills | undefined;
};

function requestedOptions(planned: Options, request: RequestedSkills | undefined): Options {
  return request === undefined ? planned : { ...planned, skills: [...request.skills] };
}

async function closedPlan(run: CodingAgentRun, step: CodingStep, plan: LaunchPlan<McpServerConfig>, sshAgentSocket: string | undefined): Promise<void> {
  if (sshAgentSocket) await run.sshAgents.stop(step.owner);
  await plan.browser?.close();
}

export function actorSdkOptions(run: CodingAgentRun, step: CodingStep, parts: LaunchParts): Options {
  const { prepared, account, request, ...given } = parts;
  const plan = prepared?.plan;
  const claudeHome = run.accounts.configFolder(account);
  const planned: Options = {
    cwd: step.cwd,
    pathToClaudeCodeExecutable: run.claudePath,
    settings: { disableAllHooks: true },
    ...(plan ? launchOptions(plan.options.launch) : modeOptions(run.permissionMode?.() ?? 'ask', run.definition)),
    allowedTools: [`mcp__${FLOW_SERVER_NAME}__*`],
    strictMcpConfig: true,
    includePartialMessages: true,
    env: actorEnvironment(run.env, run.specId, plan ? { names: plan.profile.environment, sshAgentSocket: plan.sshAgentSocket, claudeHome } : { claudeHome }),
    ...actorModel(plan?.profile, step),
    ...prepared?.options,
  };
  const options: Options = { ...requestedOptions(planned, request), ...given };
  if (step.resumeSession) options.resume = step.resumeSession;
  options.settings = withAuthorMarks(options.settings);
  return options;
}

function unlistedServers(event: StreamEvent, listed: readonly string[]): string[] {
  if (event.type !== 'system' || event.subtype !== 'init' || !Array.isArray(event.mcp_servers)) return [];
  const names = (event.mcp_servers as Array<{ name?: unknown }>).map((server) => String(server.name));
  return names.filter((name) => name !== FLOW_SERVER_NAME && !listed.includes(name));
}

type Prepared = { prepared: PreparedPlan; account: ClaudeAccount; permissionMinutes: number; refused?: undefined } | { prepared?: undefined; refused: string };

async function prepared(run: CodingAgentRun, step: CodingStep, request: RequestedLaunch, flowServer: McpServerConfig): Promise<Prepared> {
  const permissionMode = run.permissionMode?.();
  const placedProfile = request.profile;
  const placed = { ...step, specId: run.specId };
  const account = run.accounts.choose(placedProfile.account);
  if ('refused' in account) return { refused: account.refused };
  const policy = { ...run.policy, claudeHome: account.home };
  const denyRead = [...new Set([...placedProfile.sandbox.denyRead, ...run.accounts.deniedReads(account)])];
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
  const plan = policy.planner.plan(policy, placed, { profile, sshAgentSocket, permissionMode, definition: run.definition });
  if ('refused' in plan) {
    if (sshAgentSocket) await run.sshAgents.stop(step.owner);
    return { refused: plan.refused };
  }
  if (plan.options.launch !== request.launch) {
    await closedPlan(run, step, plan, sshAgentSocket);
    return { refused: launchLevelChanged(request.launch, plan.options.launch) };
  }
  return { prepared: { plan, options: planOptions(plan, flowServer, policy.servers) }, account, permissionMinutes: policy.permissionMinutes };
}

export async function launchedCodingTurn(launch: CodingTurnLaunch, request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
  return stoppedTurnEnd(launch, await launchCodingAgent(launch.run, launchedStep(launch, request), request, host, signal), signal);
}

async function launchCodingAgent(run: CodingAgentRun, step: CodingStep, request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<ActorOutcome> {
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

  const baseContext = actorServerContext(run, host, step, () => {
    stoppedHere = true;
  }, () => limit);
  const context: ToolServerContext = {
    ...baseContext,
    wrote: (actor, line) => {
      if (actor === step.noteActor) written.push(line);
      baseContext.wrote(actor, line);
    },
  };
  const flowServer = run.actorServer(context);
  const ready = await prepared(run, step, request, flowServer);
  if (ready.refused !== undefined) {
    await run.noteLog(step.noteActor, `run refused: launch: ${ready.refused}`);
    return { kind: 'failed', sessionId, reason: ready.refused };
  }
  const { prepared: planned, account } = ready;
  const { plan } = planned;
  const kindLine = sandboxKindLine(plan.profile.sandbox);
  if (kindLine !== undefined) await run.noteLog(step.noteActor, kindLine);
  if (plan.browser) run.browsers?.add(plan.browser);
  limit = launchLimit(run, step, { account: account.name, model: plan.profile.model }, () => abort.abort());
  const callbacks = launchCallbacks({
    run,
    step,
    policy: plan.calls,
    sessionId: () => sessionId,
    permissionMinutes: ready.permissionMinutes,
    mode: run.permissionMode?.() ?? 'ask',
    definition: run.definition,
    inbox: run.inbox,
    modelInputRedactor: run.checkModelInput ? run.redactor : undefined,
    handOff: limit?.guard,
    calls: host,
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
  const interrupt = () => {
    interrupted = true;
    abort.abort();
  };
  const stopped = () => (turnStopOf(signal).kind === 'interrupt' ? interrupt() : abort.abort());
  run.interrupts?.set(step.owner, interrupt);
  if (signal.aborted) stopped();
  else signal.addEventListener('abort', stopped, { once: true });

  const onEvent = (event: StreamEvent) => {
    run.observeStream(step.owner, event);
    const miss = watch.streamEvent(event);
    if (miss) {
      failedLine ??= missedLine(miss);
      abort.abort();
    }
    const unlisted = unlistedServers(event, plan.profile.toolServers);
    if (unlisted.length > 0) {
      failedLine ??= `server not in the profile: ${unlisted.join(', ')}`;
      abort.abort();
    }
    stall.seen(event);
    if (limit) meterStream(limit.meter, event);
    if (toolCallOf(event, run.redactor) && run.suspended()) abort.abort();
    if (event.type === 'system' && event.subtype === 'init' && typeof event.session_id === 'string') {
      sessionId = event.session_id;
      host.sessionStarted(sessionId);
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
      calls: host,
    }),
    prepared: planned,
    account,
    request,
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
      tracingOptions: { metadata: subjectTraceMetadata(SPEC_TRACE_KEY, run.specId) },
      ...(tracingContext ? { tracingContext } : {}),
    });
    text = output.text;
  } catch (error) {
    failure = errorText(error);
  } finally {
    stall.stop();
    run.stallTimers.delete(step.owner);
    run.interrupts?.delete(step.owner);
    signal.removeEventListener('abort', stopped);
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
