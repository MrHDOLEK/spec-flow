import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import type { TracingContext } from '@mastra/core/observability';
import type { ToolServerContext, ToolServerFactory, RunnerStep, TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import { type AgentProfile, BROWSER_SERVER_NAME, type ContextLimitEnd, type RunnerEvent, type TurnEnd, type TurnStop, turnStopOf } from '../../core/process-engine/values/index.ts';
import type { HandOffGuard } from '../../core/process-engine/operators/index.ts';
import type { Environment } from '../../lib/child-environment/index.ts';
import type { LaunchPlan, LaunchPolicy, PlanRequest } from '../../processes/spec-flow/io/index.ts';
import {
  type ActorOutcome,
  type ActorStep,
  FLOW_SERVER_NAME,
  launchedStep,
  type ProfileStep,
  REVIEWED_ACTORS,
  reviewsBuilder,
  stoppedTurnEnd,
  type Suspension,
  type TurnLaunch,
  unconfiguredServer,
} from '../../processes/spec-flow/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { ListedServer } from './listed-servers.ts';
import { agentTmpFolder } from './local-agent-sandbox.ts';
import { type AgentRun, agentStateFolder, type MastraAgentHost, mastraAgentRunner } from './mastra-agent-runner.ts';

type StreamEvent = Record<string, unknown> & { type?: string };

type ModelStallTimer = { touch(mark?: string): void; start(): void; stop(): void };

type ModelLaunchLog = {
  launched(facts: { specId: string; owner: string; runPid: number; pid: number; args: string[] }, sessionId: string): void;
  ended(specId: string, sessionId: string, cost: number | undefined): void;
};

export interface ModelAgentRun extends AgentRun {
  readonly policy: LaunchPolicy<ListedServer>;
  readonly actorServer: ToolServerFactory<ListedServer>;
  readonly launchLog: ModelLaunchLog;
  readonly stallTimers: Map<string, ModelStallTimer>;
  readonly observation?: { readonly tracingContext?: TracingContext | undefined } | undefined;
  readonly mastraAgent?: MastraAgentHost | undefined;
  readonly browsers?: Set<{ close(): Promise<void> }> | undefined;
  readonly agentAborts?: Set<AbortController> | undefined;
  readonly interrupts?: Map<string, () => void> | undefined;
  readonly definition?: PlanRequest['definition'];
  profileEnvironment(names: readonly string[]): Environment;
  stallTimer(stalled: (suspension: Suspension) => void): ModelStallTimer;
  observeStream(owner: string, event: StreamEvent): void;
  suspended(): Suspension | undefined;
}

export type ModelStep = ActorStep<TracingContext | undefined>;

export type ModelTurnLaunch = TurnLaunch<ModelAgentRun, TracingContext | undefined>;

export type ModelLimit = { readonly meter: { runner(event: RunnerEvent): void }; readonly guard: HandOffGuard; ending(): ContextLimitEnd };

export type ModelLaunchParts = {
  serverContext(host: Pick<TurnHost, 'askHuman' | 'stopRequested'>, step: ModelStep, cutShort: () => void, limit: () => ModelLimit | undefined): ToolServerContext;
  launchLimit(step: ModelStep, model: { account: string; model?: string | undefined }, endStep: () => void): ModelLimit | undefined;
};

const NO_LIMIT_END: ContextLimitEnd = { kind: 'none' };

export const BUILDERS_REFUSED = 'the Mastra agent runner does not run the developer, its slices, qa or their critics';

const STALL_MARK_LIMIT = 160;
const EXECUTION_STOP: TurnStop = { kind: 'abort', by: 'execution-stop' };
const STALL: TurnStop = { kind: 'abort', by: 'stall' };
const INTERRUPT: TurnStop = { kind: 'interrupt' };

function streamEventOf(event: RunnerEvent, sessionId: string): StreamEvent | undefined {
  if (event.kind === 'tool-call') return { type: 'assistant', message: { content: [{ type: 'tool_use', id: event.id, name: event.name, input: event.input }] }, parent_tool_use_id: null, session_id: sessionId };
  if (event.kind === 'text') return { type: 'assistant', message: { content: [{ type: 'text', text: event.text }] }, parent_tool_use_id: null, session_id: sessionId };
  return undefined;
}

function servedServers(run: ModelAgentRun, profile: AgentProfile, flowServer: ListedServer, browser: ListedServer | undefined): Record<string, ListedServer> | string {
  const chosen: Record<string, ListedServer> = { [FLOW_SERVER_NAME]: flowServer };
  for (const name of profile.toolServers.filter((listed) => listed !== FLOW_SERVER_NAME)) {
    const config = name === BROWSER_SERVER_NAME && browser ? browser : run.policy.servers[name];
    if (config === undefined) return unconfiguredServer(name);
    chosen[name] = config;
  }
  return chosen;
}

export function stallMark(event: RunnerEvent, redactor: Redactor): string | undefined {
  return event.kind === 'tool-call' ? redactor.redact(`${event.name}: ${JSON.stringify(event.input)}`).slice(0, STALL_MARK_LIMIT) : undefined;
}

function agentTmpPolicy(run: ModelAgentRun, step: ModelStep): { policy: LaunchPolicy<ListedServer>; tmp: string } {
  const host = run.mastraAgent ?? {};
  const tmp = agentTmpFolder(agentStateFolder(host, run.policy.home), run.specId, step.owner);
  return { policy: { ...run.policy, places: (placed) => ({ ...run.policy.places(placed), '{tmp}': tmp }) }, tmp };
}

export async function launchedModelTurn(launch: ModelTurnLaunch, parts: ModelLaunchParts, request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd> {
  return stoppedTurnEnd(launch, await launchModelAgent({ run: launch.run, step: launchedStep(launch, request), host, signal, parts }, request.profile), signal);
}

async function launchModelAgent(hosted: HostedLaunch, runProfile: AgentProfile): Promise<ActorOutcome> {
  const { run, step } = hosted;
  const sessionId = step.resumeSession ?? randomUUID();
  const refuse = async (reason: string): Promise<ActorOutcome> => {
    await run.noteLog(step.noteActor, `run refused: launch: ${reason}`);
    return { kind: 'failed', sessionId, reason };
  };
  if (REVIEWED_ACTORS.has(runProfile.name) || reviewsBuilder(step)) return refuse(BUILDERS_REFUSED);
  const { policy, tmp } = agentTmpPolicy(run, step);
  try {
    return await launchMastraAgentIn(hosted, policy, sessionId, refuse);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

type HostedLaunch = { readonly run: ModelAgentRun; readonly step: ModelStep; readonly host: TurnHost; readonly signal: AbortSignal; readonly parts: ModelLaunchParts };

async function launchMastraAgentIn(hosted: HostedLaunch, policy: LaunchPolicy<ListedServer>, sessionId: string, refuse: (reason: string) => Promise<ActorOutcome>): Promise<ActorOutcome> {
  const { run, step, host, parts } = hosted;
  const abort = new AbortController();
  let stoppedHere = false;
  let limit: ModelLimit | undefined;
  const flowServer = run.actorServer(parts.serverContext(host, step, () => {
    stoppedHere = true;
    abort.abort(EXECUTION_STOP);
  }, () => limit));
  const placed = { ...step, specId: run.specId };
  const profile = policy.planner.profile(policy, placed);
  const plan = policy.planner.plan(policy, placed, { profile, definition: run.definition });
  if ('refused' in plan) return refuse(plan.refused);
  try {
    return await launchPlannedAgent(hosted, { policy, sessionId, refuse, abort, plan, profile, flowServer, placed }, {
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
  policy: LaunchPolicy<ListedServer>;
  sessionId: string;
  refuse: (reason: string) => Promise<ActorOutcome>;
  abort: AbortController;
  plan: LaunchPlan<ListedServer>;
  profile: AgentProfile;
  flowServer: ListedServer;
  placed: ProfileStep;
};

type AgentMarks = { stoppedHere(): boolean; setLimit(limit: ModelLimit | undefined): void };

async function launchPlannedAgent(hosted: HostedLaunch, planned: PlannedAgent, marks: AgentMarks): Promise<ActorOutcome> {
  const { run, step, host, signal, parts } = hosted;
  const { policy, sessionId, refuse, abort, plan, profile, flowServer, placed } = planned;
  let watched: Suspension | undefined;
  run.agentAborts?.add(abort);
  if (plan.browser) run.browsers?.add(plan.browser);
  const servers = servedServers(run, profile, flowServer, plan.browser?.config);
  if (typeof servers === 'string') return refuse(servers);
  const env = run.profileEnvironment(profile.environment);
  const limit = parts.launchLimit(step, { account: profile.account, model: profile.model }, () => abort.abort(EXECUTION_STOP));
  marks.setLimit(limit);
  const runner = mastraAgentRunner({
    run,
    home: policy.home,
    env,
    places: policy.places(placed),
    callPolicy: plan.calls,
    facts: policy.facts,
    systemPrompt: plan.systemPrompt,
    servers,
    host: run.mastraAgent ?? {},
    handOff: limit?.guard,
    tracingContext: step.tracingContext ?? run.observation?.tracingContext,
    calls: host,
  });
  const stall = run.stallTimer((stalled) => {
    watched ??= stalled;
    abort.abort(STALL);
  });
  run.stallTimers.set(step.owner, stall);
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    abort.abort(INTERRUPT);
  };
  const stopped = () => (turnStopOf(signal).kind === 'interrupt' ? interrupt() : abort.abort(EXECUTION_STOP));
  run.interrupts?.set(step.owner, interrupt);
  if (signal.aborted) stopped();
  else signal.addEventListener('abort', stopped, { once: true });
  host.sessionStarted(sessionId);
  run.launchLog.launched({ specId: run.specId, owner: `${step.owner} runner=mastra-agent`, runPid: process.pid, pid: process.pid, args: [`model=${profile.model ?? 'none'}`, `sandbox=${profile.sandbox.kind}`] }, sessionId);
  const onEvent = (event: RunnerEvent) => {
    const streamed = streamEventOf(event, sessionId);
    if (streamed) run.observeStream(step.owner, streamed);
    stall.touch(stallMark(event, run.redactor));
    limit?.meter.runner(event);
    if (event.kind === 'tool-call' && run.suspended()) abort.abort(EXECUTION_STOP);
  };
  const runnerStep: RunnerStep = { ...step, agentKey: step.owner, stage: step.noteActor, resumeSession: sessionId, profile };
  stall.start();
  let outcome: Awaited<ReturnType<typeof runner.run>>;
  try {
    outcome = await runner.run(runnerStep, onEvent, abort.signal);
  } finally {
    stall.stop();
    run.stallTimers.delete(step.owner);
    run.interrupts?.delete(step.owner);
    signal.removeEventListener('abort', stopped);
    run.agentAborts?.delete(abort);
    run.launchLog.ended(run.specId, sessionId, undefined);
  }
  if (watched) await run.suspend(step.noteActor, watched);
  const suspension = run.suspended();
  if (suspension && (outcome.kind === 'suspended' || watched !== undefined || marks.stoppedHere())) return { kind: 'suspended', sessionId, suspension, text: 'text' in outcome ? outcome.text : '' };
  if (interrupted) return { kind: 'interrupted', sessionId, text: 'text' in outcome ? outcome.text : '' };
  const contextLimit = limit?.ending() ?? NO_LIMIT_END;
  if (contextLimit.kind !== 'none') return { kind: 'ended', sessionId, text: 'text' in outcome ? outcome.text : '', contextLimit };
  if (outcome.kind === 'failed') return { kind: 'failed', sessionId, reason: outcome.reason };
  return { kind: 'ended', sessionId, text: outcome.text };
}
