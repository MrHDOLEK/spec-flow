import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { Mastra } from '@mastra/core';
import { type AnyExportedSpan, SpanType, TracingEventType } from '@mastra/core/observability';
import { Observability } from '@mastra/observability';
import { policyPlace, shippedOperators } from '../actor-callbacks/callback-run.fixture.ts';
import { developerProfile, launchPolicy } from '../actor-profiles/launch-policy.fixture.ts';
import { PromptQueue, type OwnerTerminal } from '../owner-prompts/prompt-queue.ts';
import { suspendLine, type Suspension } from '../run-stops/named-stops.ts';
import { FLOW_SERVER_NAME, SPEC_TRACE_KEY } from '../processes/spec-flow/values/index.ts';
import { ActorProcesses, LaunchLog, type StallTimer } from '../adapters/coding-agent/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { CONTEXT_ATTRIBUTES, SpanMeter } from '../bridges/trace-export/index.ts';
import type { ActorStep, LaunchRun, RunObservation } from './actor-launch.ts';

export function answering(answer: 'allow' | 'deny' | 'never', present = true): OwnerTerminal {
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

export function fakeRun(claude: string, terminal: OwnerTerminal, extraEnv: Record<string, string> = {}): FakeRun {
  const state = mkdtempSync(join(tmpdir(), 'spec-run-launch-'));
  const lines: string[] = [];
  const sessions: string[] = [];
  const grants = new Set<string>();
  const timers = new Map<string, StallTimer>();
  let first: Suspension | undefined;
  const queue = new PromptQueue({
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
    operators: shippedOperators(),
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
    askOwner: async () => ({ kind: 'refused', reply: 'no questions here' }),
    stopRequested: async () => 'stopped',
    writing: (_actor, write) => write(async () => {}),
    wrote: () => {},
    sessionStarted: (owner, sessionId) => {
      sessions.push(`${owner} ${sessionId}`);
    },
  };
  return run;
}

export function step(cwd: string, resumeSession?: string): ActorStep {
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
  const reading = (specId: string, usedTokens: number) => ({ at: new Date(), specId, owner, actor: owner, usedTokens, limitTokens: 500_000, windowTokens: 200_000, atLimit: false });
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
