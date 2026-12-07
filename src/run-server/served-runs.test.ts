import { describe, expect, it } from 'vitest';
import type { ProgressSink } from '../core/process-engine/io/index.ts';
import type { OpenedRun, RunWiring } from '../mastra/workflows/run-session.ts';
import { MemoryRunStore, newSnapshot } from '../mastra/workflows/run-store.ts';
import type { ViewEvent } from '../core/process-engine/values/index.ts';
import { contextWhat } from '../run-progress/progress-line.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { followerEvent } from './run-routes.ts';
import { ServedRuns } from './served-runs.ts';

const QUIET_SINK: ProgressSink = { event: () => {}, hold: () => {}, release: () => {} };
const AT = new Date(2026, 11, 6, 9, 0, 0);

describe('served runs', () => {
  it('serve: a run row carries the context meter of each session and the count of open prompts', async () => {
    const served = new ServedRuns({ questionMinutes: 5, sshAgents: () => ({}) as never });
    const wiring = served.wired({ progress: () => QUIET_SINK } as unknown as RunWiring);
    const parts = wiring.specParts?.('ZZ-1');
    if (!parts) throw new Error('no spec parts');
    const channel = parts.terminal;
    const progress = wiring.progress('ZZ-1');
    wiring.onOpen?.({ request: { specId: 'ZZ-1' }, control: { hangupSteps: () => ({}) } } as unknown as OpenedRun);
    progress.event({ at: AT, specId: 'ZZ-1', actor: 'developer', slice: 'S1', step: 'slice', what: 'started: session s-1' });
    progress.event({ at: AT, specId: 'ZZ-1', actor: 'developer', slice: 'S1', step: 'slice', what: contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }) });
    progress.event({ at: AT, specId: 'ZZ-1', actor: 'developer', slice: 'S1', step: 'slice', what: 'tool: Read {}' });
    progress.event({ at: AT, specId: 'ZZ-1', actor: 'developer', slice: 'S2', step: 'slice', what: 'started: session s-2' });
    const stop = new AbortController();
    const asked = channel.allowOrDeny({ tool: 'Bash', inputText: 'git push', inputHash: 'h1', title: '' }, 5, stop.signal).catch(() => 'aborted');
    const store = new MemoryRunStore();
    await store.put(newSnapshot('ZZ-1', false, 'ZZ-1-run'));
    const [row] = await served.rows(store);
    stop.abort();
    await asked;
    expect(row).toMatchObject({ specId: 'ZZ-1', runId: 'ZZ-1-run', openPrompts: 1, meters: [{ owner: 'S1', usedTokens: 120_000, limitTokens: 500_000 }] });
  });

  it('redaction: a follower gets the transcript of a run, never a text delta, each finished block redacted whole, and plain text where Markdown spells a secret', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    redactor.remember('PASS', 'hunter_two_42x');
    const served = new ServedRuns({ questionMinutes: 5, sshAgents: () => ({}) as never });
    const wiring = served.wired({ progress: () => QUIET_SINK } as unknown as RunWiring);
    const channel = wiring.specParts?.('ZZ-1')?.terminal;
    wiring.onOpen?.({ request: { specId: 'ZZ-1' }, control: { hangupSteps: () => ({}) } } as unknown as OpenedRun);
    const sent: ViewEvent[] = [];
    served.follow('ZZ-1', (event) => {
      const shown = followerEvent(event, redactor);
      if (shown) sent.push(shown);
    });
    channel?.transcript?.({ kind: 'text-delta', owner: 'analyst', delta: `key ${secret.slice(0, 13)}` });
    channel?.transcript?.({ kind: 'text-delta', owner: 'analyst', delta: secret.slice(13) });
    channel?.transcript?.({ kind: 'text', owner: 'analyst', text: `key ${secret}` });
    channel?.transcript?.({ kind: 'text', owner: 'analyst', text: 'pass is hunter\\_two\\_42x' });
    channel?.transcript?.({ kind: 'tool-call', owner: 'analyst', id: 't1', name: 'Bash', summary: `echo ${secret}` });
    channel?.transcript?.({ kind: 'tool-result', owner: 'analyst', id: 't1', ok: false, summary: secret });
    expect(sent).toEqual([
      { kind: 'text', owner: 'analyst', text: 'key [secret: DUMMY]' },
      { kind: 'text', owner: 'analyst', text: 'pass is hunter\\_two\\_42x', plain: true },
      { kind: 'tool-call', owner: 'analyst', id: 't1', name: 'Bash', summary: 'echo [secret: DUMMY]' },
      { kind: 'tool-result', owner: 'analyst', id: 't1', ok: false, summary: '[secret: DUMMY]' },
    ]);
  });
});
