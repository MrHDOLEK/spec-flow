import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamEvent } from './actor-stream.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { compactedLine, LaunchLog, StallTimer } from './step-watch.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const sleepCall: StreamEvent = {
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 75; echo done' } }] },
};
const taskOpen: StreamEvent = {
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 75; echo done' }],
};
const turnResult: StreamEvent = { type: 'result', subtype: 'success', total_cost_usd: 0.01 };
const taskUpdated: StreamEvent = { type: 'system', subtype: 'task_updated', task_id: 'b1' };
const tasksDone: StreamEvent = { type: 'system', subtype: 'background_tasks_changed', tasks: [] };

type Recorded = { at: number; event: StreamEvent };

const qaEventOrder: Recorded[] = [
  { at: 9.4 * SECOND, event: sleepCall },
  { at: 9.4 * SECOND, event: taskOpen },
  { at: 10.9 * SECOND, event: turnResult },
  { at: 84.4 * SECOND, event: taskUpdated },
  { at: 84.4 * SECOND, event: tasksDone },
];

async function replay(timer: StallTimer, events: Recorded[]): Promise<number> {
  let now = 0;
  for (const { at, event } of events) {
    await vi.advanceTimersByTimeAsync(at - now);
    now = at;
    timer.seen(event);
  }
  return now;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('step watch', () => {
  it('compacted: a compact boundary gives its line with the tokens before the compaction', () => {
    const boundary: StreamEvent = { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 167_000 } };

    const line = compactedLine(boundary);

    expect(line).toBe('context compacted: 167000');
  });

  it('stop: stalled counts a background task against its own limit', async () => {
    vi.useFakeTimers();
    const stalls: string[] = [];
    const timer = new StallTimer(1, (detail) => stalls.push(detail), new SecretRedactor(), 3);
    timer.start();
    const now = await replay(timer, qaEventOrder);
    expect(stalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(MINUTE - SECOND);
    expect(stalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(stalls).toEqual(['Bash: {"command":"sleep 75; echo done"}']);
    expect(now).toBe(84.4 * SECOND);
  });

  it('stop: stalled fires at the task limit when an open background task stays silent', async () => {
    vi.useFakeTimers();
    const stalls: string[] = [];
    const timer = new StallTimer(1, (detail) => stalls.push(detail), new SecretRedactor(), 3);
    timer.start();
    await replay(timer, qaEventOrder.slice(0, 3));
    await vi.advanceTimersByTimeAsync(3 * MINUTE - SECOND);
    expect(stalls).toEqual([]);
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(stalls).toEqual(['Bash: {"command":"sleep 75; echo done"}, with a background task open']);
  });

  it('stop: stalled keeps the stall limit when no background task is open', async () => {
    vi.useFakeTimers();
    const stalls: string[] = [];
    const timer = new StallTimer(1, (detail) => stalls.push(detail), new SecretRedactor(), 3);
    timer.start();
    timer.seen(sleepCall);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(stalls).toEqual(['Bash: {"command":"sleep 75; echo done"}']);
  });

  it('stop: stalled redacts the whole tool call before the cut', async () => {
    vi.useFakeTimers();
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', 'dummyvalue0123456789abcdef');
    const stalls: string[] = [];
    const timer = new StallTimer(1, (detail) => stalls.push(detail), redactor, 3);
    timer.start();
    const command = `${'x'.repeat(95)} dummyvalue0123456789abcdef`;
    timer.seen({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command } }] } });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(stalls).toHaveLength(1);
    expect(stalls[0]).not.toContain('dummyv');
    expect(stalls[0]).toHaveLength(120);
  });
});

describe('redaction', () => {
  it('redaction: the launch log names a remembered value instead of the value', () => {
    const redactor = new SecretRedactor();
    redactor.remember('SPEC_VAULT_KEY', 'vault-key-value-0123456789');
    const launchPath = join(mkdtempSync(join(tmpdir(), 'spec-run-redaction-')), 'launch.log');

    new LaunchLog(launchPath, redactor).ended('ZZ-1', 'session vault-key-value-0123456789', undefined);

    expect(readFileSync(launchPath, 'utf8')).toContain('session=session [secret: SPEC_VAULT_KEY] cost=none');
  });
});
