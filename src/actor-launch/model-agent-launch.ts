import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { type LaunchPlan, type LaunchPolicy, type ProfileStep, stepProfile } from '../actor-profiles/launch-plan.ts';
import type { RunnerStep } from '../core/process-engine/io/index.ts';
import { type ActorProfile, BROWSER_SERVER_NAME, type RunnerEvent, type TurnStop } from '../core/process-engine/values/index.ts';
import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import type { Suspension } from '../run-stops/named-stops.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { agentStateFolder, agentTmpFolder, type ListedServer, mastraAgentRunner } from '../adapters/model-agent/index.ts';
import { actorEnvironment, StallTimer, stalledSuspension, type StreamEvent } from '../adapters/coding-agent/index.ts';
import { type ActorOutcome, type ActorStep, actorServerContext, type LaunchRun, promptedPlan, REVIEWED_ACTORS, reviewsBuilder } from './actor-launch.ts';
import { type LaunchLimit, launchLimit, limitEnding } from './launch-context-limit.ts';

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

function servedServers(run: LaunchRun, profile: ActorProfile, flowServer: ListedServer, browser: ListedServer | undefined): Record<string, ListedServer> | string {
  const chosen: Record<string, ListedServer> = { [FLOW_SERVER_NAME]: flowServer };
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

export async function launchModelAgent(run: LaunchRun, step: ActorStep, runProfile: ActorProfile): Promise<ActorOutcome> {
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
    abort.abort(EXECUTION_STOP);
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
  flowServer: ListedServer;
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
  const limit = launchLimit(run, step, { account: profile.account, model: profile.model }, () => abort.abort(EXECUTION_STOP));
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
    abort.abort(STALL);
  }, run.redactor, run.taskMinutes);
  run.stallTimers.set(step.owner, stall);
  let interrupted = false;
  run.interrupts?.set(step.owner, () => {
    interrupted = true;
    abort.abort(INTERRUPT);
  });
  run.sessionStarted(step.owner, sessionId);
  run.launchLog.launched({ specId: run.specId, owner: `${step.owner} runner=mastra-agent`, runPid: process.pid, pid: process.pid, args: [`model=${profile.model ?? 'none'}`, `sandbox=${profile.sandbox.kind}`] }, sessionId);
  const onEvent = (event: RunnerEvent) => {
    const streamed = streamEventOf(event, sessionId);
    if (streamed) run.observeStream(step.owner, streamed);
    stall.touch(stallMark(event, run.redactor));
    limit?.meter.runner(event);
    if (event.kind === 'tool-call' && run.suspended()) abort.abort(EXECUTION_STOP);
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
