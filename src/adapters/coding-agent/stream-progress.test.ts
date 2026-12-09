import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProgressEvent } from '../../core/process-engine/values/index.ts';
import { ProgressPrinter, progressLogPath, shortWhat } from '../progress-log-file/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { RunActivity } from './run-activity.ts';
import { streamProgress } from './stream-progress.ts';

const folders: string[] = [];

function scratchHome(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-progress-'));
  folders.push(folder);
  return folder;
}

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const AT = new Date(2026, 11, 5, 14, 2, 7);

function event(what: string): ProgressEvent {
  return { at: AT, subject: 'ZZ-4', stage: 'developer', step: 'work', what };
}

describe('progress', () => {
  it('progress: a tool call keeps its first 80 characters, and an end its cost', () => {
    const long = 'x'.repeat(200);
    const call = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: long } }] } };
    const [what] = streamProgress(call);
    expect(shortWhat(what ?? '')).toBe(`tool: ${`Bash {"command":"${long}`.slice(0, 80)}`);
    expect(streamProgress({ type: 'result', total_cost_usd: 0.4213 })).toEqual(['ended: cost $0.42']);
    expect(streamProgress({ type: 'result' })).toEqual(['ended: cost unknown']);
    expect(streamProgress({ type: 'user' })).toEqual([]);
  });

  it('redaction: a tool call is redacted whole before its line and the status are cut', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    const call = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: `${'x'.repeat(50)} ${secret}` } }] } };
    const printed: string[] = [];
    const printer = new ProgressPrinter({ logPath: progressLogPath(scratchHome(), 'ZZ-4'), print: (line) => printed.push(line), redactor });
    const activity = new RunActivity(() => AT, redactor);
    activity.started('developer', []);
    for (const what of activity.streamed('developer', call)) printer.event(event(what));
    const status = activity.lines({ head: 'ZZ-4', sessions: [{ owner: 'developer', role: 'actor', noteActor: 'developer', sessionId: 's-1' }], stallLeft: new Map(), pids: [] });
    expect([...printed, ...status].join('\n')).not.toContain(secret.slice(0, 8));
    expect(printed[0]).toContain('[secret: ');
  });
});
