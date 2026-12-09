import { SystemClock } from '../../lib/clock/index.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { Mastra } from '@mastra/core';
import { type AnyExportedSpan, SpanType, TracingEventType } from '@mastra/core/observability';
import { Observability } from '@mastra/observability';
import { policyPlace } from '../call-target-facts/call-policy.fixture.ts';
import { developerProfile, launchPolicy } from './launch-policy.fixture.ts';
import { PromptQueue } from '../../processes/spec-flow/operators/index.ts';
import type { HumanChannel, TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import { type ActorOutcome, FLOW_SERVER_NAME, SPEC_TRACE_KEY, suspendLine, type Suspension } from '../../processes/spec-flow/values/index.ts';
import { actorEnvironment, ActorProcesses, LaunchLog, type RunObservation, stalledSuspension, StallTimer } from './index.ts';
import { launchAccounts } from '../agent-accounts/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { CONTEXT_ATTRIBUTES, SpanMeter } from '../../bridges/trace-export/index.ts';
import { AgentTurn, TURN_DONE } from '../../core/process-engine/operators/index.ts';
import { modeNamed } from '../../core/process-engine/rules/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { DEFAULT_PERMISSIONS, stepProfile } from '../../processes/spec-flow/rules/index.ts';
import { mastraTurnRunner, type ModelAgentRun, type ModelLaunchParts } from '../model-agent/index.ts';
import type { AgentRunner } from '../../core/process-engine/io/index.ts';
import type { ActorStep, TurnLaunch as RunTurnLaunch } from '../../processes/spec-flow/values/index.ts';
import { actorServerContext, type CodingAgentRun, CodingAgentRunner, launchLimit } from './index.ts';

export type LaunchRun = CodingAgentRun & ModelAgentRun;

export type LaunchStep = ActorStep<RunObservation['tracingContext']>;

export type TurnLaunch = RunTurnLaunch<LaunchRun, RunObservation['tracingContext']>;

export function modelLaunchParts(launch: TurnLaunch): ModelLaunchParts {
  return {
    serverContext: (host, step, cutShort, limit) => actorServerContext(launch.run, host, step, cutShort, limit),
    launchLimit: (step, model, endStep) => launchLimit(launch.run, step, model, endStep),
  };
}

function turnRunner(launch: TurnLaunch): AgentRunner {
  return launch.profile.runner === 'mastra-agent' ? mastraTurnRunner(launch, modelLaunchParts(launch)) : new CodingAgentRunner(launch);
}

const LAUNCH_JUDGES_CALLS = { kind: 'defer' } as const;

export function standInHost(step: LaunchStep, sessions: string[] | undefined): TurnHost {
  return {
    sessionStarted: (session) => {
      sessions?.push(`${step.owner} ${session}`);
    },
    appendClaimed: async () => {},
    askHuman: async () => ({ kind: 'refused', reply: 'no questions here' }),
    decideCall: async () => LAUNCH_JUDGES_CALLS,
    stopRequested: async () => 'stopped',
    handOff: async () => 'the launch writes its own hand-off',
  };
}

export type LaunchRunners = (launch: TurnLaunch) => AgentRunner;

export async function launchActor(
  run: LaunchRun & { sessions?: string[] },
  step: LaunchStep,
  asked: Partial<Pick<TurnRequest, 'launch'>> = {},
  runners: LaunchRunners = turnRunner,
): Promise<ActorOutcome> {
  const profile = stepProfile(run.policy, { ...step, specId: run.specId });
  const planned = modeNamed((run.definition ?? specFlow).permissions, run.permissionMode?.() ?? DEFAULT_PERMISSIONS.start)?.launch ?? 'ask-each';
  const launch = asked.launch ?? planned;
  const request: TurnRequest = { step: step.step, cwd: step.cwd, prompt: step.prompt, profile, launch, skills: profile.skills, start: step.contextStart ?? 'first', session: step.resumeSession };
  let launched: ActorOutcome | undefined;
  await new AgentTurn<LaunchStep>({
    opening: async (turn) => turn,
    runner: (turn) =>
      runners({
        run,
        step: turn,
        profile,
        ended: (outcome) => {
          launched = outcome;
        },
      }),
    request: () => request,
    host: (turn) => standInHost(turn, run.sessions),
    away: async () => {},
    withdrawn: async () => {},
    closing: async () => {},
    following: async () => TURN_DONE,
  }).take(step, new AbortController().signal);
  if (launched === undefined) throw new Error(`the turn of ${step.owner} reported no outcome`);
  return launched;
}

type PartsSource = Pick<LaunchRun, 'policy' | 'stallMinutes' | 'redactor' | 'taskMinutes' | 'env' | 'specId'>;

export function launchParts(source: () => PartsSource): Pick<LaunchRun, 'accounts' | 'stallTimer' | 'profileEnvironment'> {
  const accounts = () => launchAccounts(undefined, { home: source().policy.home, defaultHome: source().policy.claudeHome });
  return {
    accounts: {
      choose: (name) => accounts().choose(name),
      deniedReads: (account) => accounts().deniedReads(account),
      configFolder: (account) => accounts().configFolder(account),
    },
    stallTimer: (stalled) => {
      const run = source();
      return new StallTimer(run.stallMinutes, (lastToolCall) => stalled(stalledSuspension(lastToolCall)), run.redactor, run.taskMinutes);
    },
    profileEnvironment: (names) => actorEnvironment(source().env, source().specId, { names }),
  };
}

export function answering(answer: 'allow' | 'deny' | 'never', present = true): HumanChannel {
  return {
    present,
    close: () => {},
    choose: () => new Promise(() => {}),
    allowOrDeny: (_permission, _minutes, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        if (answer !== 'never') resolve(answer);
      }),
  };
}

export type FakeRun = LaunchRun & { lines: string[]; sessions: string[]; grants: Set<string>; first: Suspension | undefined };

export function fakeRun(claude: string, terminal: HumanChannel, extraEnv: Record<string, string> = {}): FakeRun {
  const state = mkdtempSync(join(tmpdir(), 'spec-run-launch-'));
  const lines: string[] = [];
  const sessions: string[] = [];
  const grants = new Set<string>();
  const timers = new Map<string, StallTimer>();
  let first: Suspension | undefined;
  const queue = new PromptQueue({
    clock: new SystemClock(),
    terminal,
    permissionMinutes: 10,
    onWait: (prompt) => timers.get(prompt.owner)?.pause(),
    onAnswer: (prompt) => timers.get(prompt.owner)?.resume(),
  });
  const run: FakeRun = {
    specId: 'ZZ-1',
    answerPolicy: { traits: { reviewsAtEnd: false, opensPullRequest: false } },
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(state, 'launch.log'), new SecretRedactor()),
    redactor: new SecretRedactor(),
    env: { ...process.env, SPEC_VAULT_KEY: 'secret-value', SPEC_RUN_CLAUDE_HOME: '/Users/someone/.claude-mastra', ...extraEnv },
    claudePath: claude,
    stallMinutes: 15,
    actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] }),
    stallTimers: timers,
    policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), credentials: {} })),
    inbox: { take: () => [], delivered: async () => {} },
    taskMinutes: 60,
    sshAgents: { start: async () => '', stop: async () => {} },
    sshKey: async () => '',
    observeStream: () => {},
    queue,
    lines,
    sessions,
    grants,
    get first() {
      return first;
    },
    suspended: () => first,
    async suspend(noteActor, suspension) {
      if (first) return;
      first = suspension;
      lines.push(`${noteActor}: ${suspendLine(suspension)}`);
    },
    async noteLog(noteActor, line) {
      lines.push(`${noteActor}: ${line}`);
    },
    takeGrant(sessionId, hash) {
      return grants.delete(`${sessionId} ${hash}`);
    },
    writing: (_actor, write) => write(async () => {}),
    wrote: () => {},
    definition: specFlow,
    ...launchParts(() => run),
  };
  return run;
}

export function step(cwd: string, resumeSession?: string): LaunchStep {
  const base = { owner: 'developer', noteActor: 'developer', role: 'actor' as const, step: 'work', cwd, prompt: 'Build it.' };
  return resumeSession ? { ...base, resumeSession } : base;
}

type MeteredObservation = { observation: RunObservation; modelContext(): Promise<unknown[]>; close(): Promise<void> };

export function meteredObservation(owner: string): MeteredObservation {
  const meter = new SpanMeter(SPEC_TRACE_KEY);
  const ended: AnyExportedSpan[] = [];
  const capture = {
    name: 'span-capture',
    exportTracingEvent: async (event: { type: string; exportedSpan: AnyExportedSpan }) => {
      if (event.type === TracingEventType.SPAN_ENDED) ended.push(event.exportedSpan);
    },
    flush: async () => {},
    shutdown: async () => {},
  };
  const mastra = new Mastra({
    logger: false,
    observability: new Observability({ configs: { local: { serviceName: 'spec-run-launch-test', exporters: [capture], spanOutputProcessors: [meter] } } }),
  });
  const reading = (specId: string, usedTokens: number) => ({ at: new Date(), subject: specId, agentKey: owner, stage: owner, usedTokens, limitTokens: 500_000, windowTokens: 200_000, atLimit: false });
  meter.record(reading('ZZ-1', 111_111));
  meter.record(reading('ZZ-2', 222_222));
  const step = mastra.observability.getDefaultInstance()?.startSpan({ type: SpanType.GENERIC, name: 'step' });
  return {
    observation: { mastra, tracingContext: { currentSpan: step } },
    modelContext: async () => {
      step?.end();
      await mastra.observability.getDefaultInstance()?.flush();
      return ended.filter((span) => span.type === SpanType.MODEL_GENERATION).map((span) => (span.attributes as Record<string, unknown> | undefined)?.[CONTEXT_ATTRIBUTES.used]);
    },
    close: () => mastra.shutdown(),
  };
}
