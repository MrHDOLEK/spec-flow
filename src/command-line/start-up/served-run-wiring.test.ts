import { describe, expect, it } from 'vitest';
import type { ProgressSink } from '../../core/process-engine/io/index.ts';
import { type ChosenAnswer, contextOf, contextWhat, type OpenPrompt, type PermissionAnswer, type ProgressEvent, type AgentMeter } from '../../core/process-engine/values/index.ts';
import { ExecutionRegistry } from '../../core/process-engine/runtime/index.ts';
import { LOCAL_SCOPES, type LocalOpenedRun as OpenedRun, type LocalParts, type LocalTracing } from './local-run-wiring.ts';
import type { LocalRunMachine } from './local-run-machine.ts';
import { openRun, type RunWiring, storedRunRow } from '../../processes/spec-flow/api/index.ts';
import { unreservedHost } from '../../processes/spec-flow/values/index.ts';
import { hostedWorkflows, storedRows } from '../../bridges/workflow-host/index.ts';
import { servedWiring } from './served-run-wiring.ts';
import { memoryRunStore } from '../../processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';

class RecordingChannel {
  readonly present = true;
  readonly subject: string;
  readonly #meters = new Map<string, AgentMeter>();
  readonly #open = new Set<OpenPrompt>();

  constructor(subject: string) {
    this.subject = subject;
  }

  choose(): Promise<ChosenAnswer> {
    return new Promise(() => {});
  }

  allowOrDeny(_permission: unknown, minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    const prompt: OpenPrompt = { id: `${this.subject}-${this.#open.size + 1}`, subject: this.subject, agentKey: '', kind: 'permission', permission: { tool: '', inputText: '', inputHash: '', title: '' }, minutes };
    this.#open.add(prompt);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })).finally(() => this.#open.delete(prompt)) as Promise<PermissionAnswer>;
  }

  progress(event: ProgressEvent): void {
    const use = contextOf(event.what);
    const key = event.lane ?? event.stage;
    if (use) this.#meters.set(key, { agentKey: key, ...use });
  }

  meters(): AgentMeter[] {
    return [...this.#meters.values()];
  }

  openPrompts(): OpenPrompt[] {
    return [...this.#open];
  }

  lastEventAt(): Date | undefined {
    return undefined;
  }

  answer(): { kind: 'unknown-prompt' } {
    return { kind: 'unknown-prompt' };
  }

  tell(): string {
    return '';
  }

  interrupt(): string {
    return '';
  }

  switchMode(): string {
    return '';
  }

  follow(): () => void {
    return () => {};
  }

  close(): void {}
}

const remoteChannels = (subject: string) => new RecordingChannel(subject);

const QUIET_SINK: ProgressSink = { event: () => {}, hold: () => {}, release: () => {} };
const AT = new Date(2026, 11, 6, 9, 0, 0);

describe('served wiring', () => {
  it('serve: a run row carries the context meter of each session and the count of open prompts', async () => {
    const served = hostedWorkflows({ scopes: LOCAL_SCOPES, registry: new ExecutionRegistry<undefined, OpenedRun>(), humanChannels: remoteChannels, parts: () => ({}) as never });
    const wiring = servedWiring(served, { progress: () => QUIET_SINK } as unknown as RunWiring<LocalRunMachine, LocalParts, LocalTracing>);
    const parts = wiring.specParts?.('ZZ-1');
    if (!parts) throw new Error('no spec parts');
    const channel = parts.terminal;
    const progress = wiring.progress('ZZ-1');
    wiring.onOpen?.({ request: { specId: 'ZZ-1' }, control: { hangupSteps: () => ({}) }, hostKey: undefined } as unknown as OpenedRun);
    progress.event({ at: AT, subject: 'ZZ-1', stage: 'developer', lane: 'S1', step: 'slice', what: 'started: session s-1' });
    progress.event({ at: AT, subject: 'ZZ-1', stage: 'developer', lane: 'S1', step: 'slice', what: contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }) });
    progress.event({ at: AT, subject: 'ZZ-1', stage: 'developer', lane: 'S1', step: 'slice', what: 'tool: Read {}' });
    progress.event({ at: AT, subject: 'ZZ-1', stage: 'developer', lane: 'S2', step: 'slice', what: 'started: session s-2' });
    const stop = new AbortController();
    const asked = channel.allowOrDeny({ tool: 'Bash', inputText: 'git push', inputHash: 'h1', title: '' }, 5, stop.signal).catch(() => 'aborted');
    const store = memoryRunStore();
    await store.save(freshSnapshot('ZZ-1', false, 'ZZ-1-run'));
    const [row] = await storedRows(served, { every: () => store.every(), rowOf: (snapshot) => storedRunRow(snapshot, snapshot.status) });
    stop.abort();
    await asked;
    expect(row).toMatchObject({ subject: 'ZZ-1', rowId: 'ZZ-1-run', openPrompts: 1, meters: [{ agentKey: 'S1', usedTokens: 120_000, limitTokens: 500_000 }] });
  });

  it('serve: a workflow run id is reserved for the claim step only while its start-async runs', async () => {
    const served = hostedWorkflows({ scopes: LOCAL_SCOPES, registry: new ExecutionRegistry<undefined, OpenedRun>(), humanChannels: remoteChannels, parts: () => ({}) as never });
    const wiring = servedWiring(served, { progress: () => QUIET_SINK } as unknown as RunWiring<LocalRunMachine, LocalParts, LocalTracing>);
    const before = wiring.hostReserved?.('wf-1');
    let during: boolean | undefined;

    await served.starting('wf-1', async () => {
      during = wiring.hostReserved?.('wf-1');
    });

    expect([before, during, wiring.hostReserved?.('wf-1')]).toEqual([false, true, false]);
  });

  it('serve: the claim step refuses a workflow run id that no start-async reserved', async () => {
    const served = hostedWorkflows({ scopes: LOCAL_SCOPES, registry: new ExecutionRegistry<undefined, OpenedRun>(), humanChannels: remoteChannels, parts: () => ({}) as never });
    const wiring = servedWiring(served, { progress: () => QUIET_SINK } as unknown as RunWiring<LocalRunMachine, LocalParts, LocalTracing>);

    const opened = await openRun(wiring, { specId: 'ZZ-1', kind: 'start' }, 'wf-1');

    expect(opened).toEqual({ kind: 'refused', message: unreservedHost('ZZ-1', 'wf-1') });
  });
});
