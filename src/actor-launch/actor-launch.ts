import type { McpServerConfig, Options } from '@anthropic-ai/claude-agent-sdk';
import type { Mastra } from '@mastra/core';
import { ClaudeSDKAgent } from '@mastra/claude';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { type CallbackWatch, missedLine } from '../actor-callbacks/callback-watch.ts';
import { type CallLists, launchCallbacks } from '../actor-callbacks/launch-callbacks.ts';
import { type LaunchPlan, type LaunchPolicy, launchPlan, type PlanInput, type ProfileStep, stepProfile } from '../actor-profiles/launch-plan.ts';
import { modeOptions } from '../actor-profiles/profile-options.ts';
import type { TakingInbox } from '../actor-callbacks/told-words.ts';
import type { ActorServerContext, ActorServerFactory as ServerFactory, RunnerStep } from '../core/process-engine/io/index.ts';
import { type ActorRole, type AskedQuestion, type AskOwnerResult, type ModeName, type ActorProfile, BROWSER_SERVER_NAME, type RunnerEvent } from '../core/process-engine/values/index.ts';
import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import { actorSystemPrompt } from '../actor-prompts/system-prompt.ts';
import type { Suspension } from '../run-stops/named-stops.ts';
import type { Environment } from '../lib/child-environment/index.ts';
import type { RecordedWrite } from '../core/process-engine/storage/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { type ClaudeAccount, DEFAULT_ACCOUNT } from '../machine-upkeep/agent-accounts/index.ts';
import { CLAUDE_FOLDER, accountSecretFiles, type AccountChoice, type ClaudeAccounts } from '../claude-accounts/claude-accounts.ts';
import { agentStateFolder, type MastraAgentHost, mastraAgentRunner } from '../mastra-agent-runner/mastra-agent-runner.ts';
import { agentTmpFolder } from '../mastra-agent-runner/local-agent-sandbox.ts';
import { actorEnvironment } from './actor-environment.ts';
import type { ActorProcesses, ChildRecord } from './actor-processes.ts';
import type { PermissionGateRun } from '../actor-callbacks/owner-permission.ts';
import { permissionGate } from './permission-gate.ts';
import {
  StallTimer,
  stalledSuspension,
  toolCallOf,
  usageLimitSuspension,
  type LaunchLog,
} from './step-watch.ts';
import type { StreamEvent } from '../actor-stream/actor-stream.ts';
import { errorText } from '../lib/error-text/index.ts';
import { agentTracingOptions } from '../run-telemetry/span-meter.ts';
import type { ContextLimitEnd, SessionStart } from '../context-hand-off/hand-off-guard.ts';
import { writeHandOff } from '../context-hand-off/hand-off-note.ts';
import { type LaunchLimit, launchLimit, limitEnding, type LimitedRun } from './launch-context-limit.ts';


export type { ActorServerContext } from '../core/process-engine/io/index.ts';
export type { ActorRole } from '../core/process-engine/values/index.ts';

export type ActorServerFactory = ServerFactory<McpServerConfig>;

export type RunObservation = {
  mastra: Mastra;
  tracingContext: NonNullable<Parameters<ClaudeSDKAgent['generate']>[1]>['tracingContext'];
};

export type ActorSshAgentStarter = {
  start(owner: string, keyText: string): Promise<string>;
  stop(owner: string): Promise<void>;
};

export interface LaunchRun extends PermissionGateRun, LimitedRun {
  readonly specId: string;
  readonly answerPolicy: { readonly traits: unknown };
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly actorServer: ActorServerFactory;
  readonly redactor: Redactor;
  readonly stallTimers: Map<string, StallTimer>;
  readonly observation?: RunObservation | undefined;
  readonly policy: LaunchPolicy;
  readonly inbox: TakingInbox;
  readonly taskMinutes: number;
  readonly sshAgents: ActorSshAgentStarter;
  readonly accounts?: ClaudeAccounts | undefined;
  readonly mastraAgent?: MastraAgentHost | undefined;
  readonly browsers?: Set<{ close(): Promise<void> }> | undefined;
  readonly agentAborts?: Set<AbortController> | undefined;
  readonly checkModelInput?: boolean | undefined;
  readonly interrupts?: Map<string, () => void> | undefined;
  readonly definition?: CallLists | undefined;
  permissionMode?(): ModeName;
  sshKey(name: string): Promise<string>;
  observeStream(owner: string, event: StreamEvent): void;
  suspended(): Suspension | undefined;
  askOwner(asker: { owner: string; sessionId: string }, noteActor: string, questions: AskedQuestion[]): Promise<AskOwnerResult>;
  stopRequested(noteActor: string, name: string, line: string, entry?: string): Promise<string>;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  sessionStarted(owner: string, sessionId: string): void;
}

export type ActorStep = {
  owner: string;
  noteActor: string;
  role: ActorRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  contextStart?: SessionStart;
  tracingContext?: RunObservation['tracingContext'];
};

export type ActorOutcome =
  | { kind: 'ended'; sessionId: string; text: string; contextLimit?: ContextLimitEnd }
  | { kind: 'suspended'; sessionId: string; suspension: Suspension; text: string }
  | { kind: 'failed'; sessionId: string; reason: string }
  | { kind: 'interrupted'; sessionId: string; text: string };

const REVIEWED_ACTORS: ReadonlySet<string> = new Set(['developer', 'qa']);
const REVIEWER_MODEL: Pick<Options, 'model' | 'effort'> = { model: 'opus', effort: 'high' };

function reviewsBuilder(step: Pick<ActorStep, 'role' | 'noteActor'>): boolean {
  return step.role === 'critic' && REVIEWED_ACTORS.has(step.noteActor);
}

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

function handOffWriter(run: LaunchRun, step: ActorStep, limit: () => LaunchLimit | undefined): Pick<ActorServerContext, 'writeHandOff'> {
  if (step.role !== 'actor' && step.role !== 'slice') return {};
  return {
    writeHandOff: async (text, notes) => {
      const reply = await writeHandOff(notes, run.redactor, { actor: step.noteActor, name: step.owner, text });
      if (reply === 'ok') limit()?.guard.wrote();
      return reply;
    },
  };
}

export function actorServerContext(
  run: LaunchRun,
  step: ActorStep,
  sessionId: () => string,
  cutShort: () => void,
  limit: () => LaunchLimit | undefined = () => undefined,
): ActorServerContext {
  return {
    specId: run.specId,
    actor: step.noteActor,
    role: step.role,
    step: step.step,
    traits: run.answerPolicy.traits,
    redactor: run.redactor,
    askOwner: async (questions) => {
      const result = await run.askOwner({ owner: step.owner, sessionId: sessionId() }, step.noteActor, questions);
      if (run.suspended()) cutShort();
      return result;
    },
    stop: async (name, line, entry) => {
      const reply = await run.stopRequested(step.noteActor, name, line, entry);
      if (run.suspended()) cutShort();
      return reply;
    },
    writing: (actor, write) => run.writing(actor, write),
    wrote: (actor, line) => run.wrote(actor, line),
    ...handOffWriter(run, step, limit),
  };
}

type Prepared = { plan: LaunchPlan; account: ClaudeAccount; permissionMinutes: number; refused?: undefined } | { plan?: undefined; refused: string };

function promptedPlan(policy: LaunchPolicy, step: ProfileStep, input: PlanInput): LaunchPlan | { refused: string } {
  const plan = launchPlan(policy, step, input);
  if ('refused' in plan) return plan;
  try {
    return { ...plan, options: { ...plan.options, systemPrompt: actorSystemPrompt(plan.profile, policy.languages) } };
  } catch (error) {
    return { refused: errorText(error) };
  }
}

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

export async function launchActor(run: LaunchRun, step: ActorStep): Promise<ActorOutcome> {
  const profile = stepProfile(run.policy, { ...step, specId: run.specId });
  if (profile.runner === 'mastra-agent') return launchMastraAgent(run, step, profile);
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

export const BUILDERS_REFUSED = 'the Mastra agent runner does not run the developer, its slices, qa or their critics';

const STALL_MARK_LIMIT = 160;

function streamEventOf(event: RunnerEvent, sessionId: string): StreamEvent | undefined {
  if (event.kind === 'tool-call') return { type: 'assistant', message: { content: [{ type: 'tool_use', id: event.id, name: event.name, input: event.input }] }, parent_tool_use_id: null, session_id: sessionId };
  if (event.kind === 'text') return { type: 'assistant', message: { content: [{ type: 'text', text: event.text }] }, parent_tool_use_id: null, session_id: sessionId };
  return undefined;
}

function servedServers(run: LaunchRun, profile: ActorProfile, flowServer: McpServerConfig, browser: McpServerConfig | undefined): Record<string, McpServerConfig> | string {
  const chosen: Record<string, McpServerConfig> = { [FLOW_SERVER_NAME]: flowServer };
  for (const name of profile.mcpServers.filter((listed) => listed !== FLOW_SERVER_NAME)) {
    const config = name === BROWSER_SERVER_NAME && browser ? browser : run.policy.servers[name];
    if (config === undefined) return `the profile names the MCP server ${name}, and the run has no configuration for it`;
    chosen[name] = config;
  }
  return chosen;
}

export function stallMark(event: RunnerEvent, redactor: Redactor): string | undefined {
  return event.kind === 'tool-call' ? redactor.redact(`${event.name}: ${JSON.stringify(event.input)}`).slice(0, STALL_MARK_LIMIT) : undefined;
}

function agentTmpPolicy(run: LaunchRun, step: ActorStep): { policy: LaunchPolicy; tmp: string } {
  const host = run.mastraAgent ?? {};
  const tmp = agentTmpFolder(agentStateFolder(host, run.policy.home), run.specId, step.owner);
  return { policy: { ...run.policy, places: (placed) => ({ ...run.policy.places(placed), '{tmp}': tmp }) }, tmp };
}

async function launchMastraAgent(run: LaunchRun, step: ActorStep, runProfile: ActorProfile): Promise<ActorOutcome> {
  const sessionId = step.resumeSession ?? randomUUID();
  const refuse = async (reason: string): Promise<ActorOutcome> => {
    await run.noteLog(step.noteActor, `run refused: launch: ${reason}`);
    return { kind: 'failed', sessionId, reason };
  };
  if (REVIEWED_ACTORS.has(runProfile.actor) || reviewsBuilder(step)) return refuse(BUILDERS_REFUSED);
  const { policy, tmp } = agentTmpPolicy(run, step);
  try {
    return await launchMastraAgentIn(run, step, policy, sessionId, refuse);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function launchMastraAgentIn(run: LaunchRun, step: ActorStep, policy: LaunchPolicy, sessionId: string, refuse: (reason: string) => Promise<ActorOutcome>): Promise<ActorOutcome> {
  const abort = new AbortController();
  let stoppedHere = false;
  let limit: LaunchLimit | undefined;
  const flowServer = run.actorServer(actorServerContext(run, step, () => sessionId, () => {
    stoppedHere = true;
    abort.abort();
  }, () => limit));
  const placed = { ...step, specId: run.specId };
  const profile = stepProfile(policy, placed);
  const plan = promptedPlan(policy, placed, { profile, flowServer, definition: run.definition });
  if ('refused' in plan) return refuse(plan.refused);
  try {
    return await launchPlannedAgent(run, step, { policy, sessionId, refuse, abort, plan, profile, flowServer, placed }, {
      stoppedHere: () => stoppedHere,
      setLimit: (made) => {
        limit = made;
      },
    });
  } finally {
    if (plan.browser) {
      run.browsers?.delete(plan.browser);
      await plan.browser.close();
    }
  }
}

type PlannedAgent = {
  policy: LaunchPolicy;
  sessionId: string;
  refuse: (reason: string) => Promise<ActorOutcome>;
  abort: AbortController;
  plan: LaunchPlan;
  profile: ActorProfile;
  flowServer: McpServerConfig;
  placed: ProfileStep;
};

type AgentMarks = { stoppedHere(): boolean; setLimit(limit: LaunchLimit | undefined): void };

async function launchPlannedAgent(run: LaunchRun, step: ActorStep, planned: PlannedAgent, marks: AgentMarks): Promise<ActorOutcome> {
  const { policy, sessionId, refuse, abort, plan, profile, flowServer, placed } = planned;
  let watched: Suspension | undefined;
  run.agentAborts?.add(abort);
  if (plan.browser) run.browsers?.add(plan.browser);
  const servers = servedServers(run, profile, flowServer, plan.browser?.config);
  if (typeof servers === 'string') return refuse(servers);
  const env = actorEnvironment(run.env, run.specId, { names: profile.environment });
  const systemPrompt = plan.options.systemPrompt;
  const limit = launchLimit(run, step, { account: profile.account, model: profile.model }, () => abort.abort());
  marks.setLimit(limit);
  const runner = mastraAgentRunner({
    run,
    home: policy.home,
    env,
    places: policy.places(placed),
    callPolicy: plan.callPolicy,
    systemPrompt: typeof systemPrompt === 'object' && systemPrompt !== null && 'prompt' in systemPrompt ? String(systemPrompt.prompt) : String(systemPrompt ?? ''),
    servers,
    host: run.mastraAgent ?? {},
    handOff: limit?.guard,
    tracingContext: step.tracingContext ?? run.observation?.tracingContext,
  });
  const stall = new StallTimer(run.stallMinutes, (lastToolCall) => {
    watched ??= stalledSuspension(lastToolCall);
    abort.abort();
  }, run.redactor, run.taskMinutes);
  run.stallTimers.set(step.owner, stall);
  let interrupted = false;
  run.interrupts?.set(step.owner, () => {
    interrupted = true;
    abort.abort();
  });
  run.sessionStarted(step.owner, sessionId);
  run.launchLog.launched({ specId: run.specId, owner: `${step.owner} runner=mastra-agent`, runPid: process.pid, pid: process.pid, args: [`model=${profile.model ?? 'none'}`, `sandbox=${profile.sandbox.kind}`] }, sessionId);
  const onEvent = (event: RunnerEvent) => {
    const streamed = streamEventOf(event, sessionId);
    if (streamed) run.observeStream(step.owner, streamed);
    stall.touch(stallMark(event, run.redactor));
    limit?.meter.runner(event);
    if (event.kind === 'tool-call' && run.suspended()) abort.abort();
  };
  const runnerStep: RunnerStep = { ...step, resumeSession: sessionId, profile };
  stall.start();
  let outcome: Awaited<ReturnType<typeof runner.run>>;
  try {
    outcome = await runner.run(runnerStep, onEvent, abort.signal);
  } finally {
    stall.stop();
    run.stallTimers.delete(step.owner);
    run.interrupts?.delete(step.owner);
    run.agentAborts?.delete(abort);
    run.launchLog.ended(run.specId, sessionId, undefined);
  }
  if (watched) await run.suspend(step.noteActor, watched);
  const suspension = run.suspended();
  if (suspension && (outcome.kind === 'suspended' || watched !== undefined || marks.stoppedHere())) return { kind: 'suspended', sessionId, suspension, text: 'text' in outcome ? outcome.text : '' };
  if (interrupted) return { kind: 'interrupted', sessionId, text: 'text' in outcome ? outcome.text : '' };
  const contextLimit = limitEnding(limit);
  if (contextLimit.kind !== 'none') return { kind: 'ended', sessionId, text: 'text' in outcome ? outcome.text : '', contextLimit };
  if (outcome.kind === 'failed') return { kind: 'failed', sessionId, reason: outcome.reason };
  return { kind: 'ended', sessionId, text: outcome.text };
}
