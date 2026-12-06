import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, type CliDeps } from '../cli/cli-command.ts';
import { command as statusCommand } from '../cli/status.ts';
import type { ProgressEvent } from '../flow-contracts/progress-events.ts';
import { MemoryRunStore, newSnapshot } from '../mastra/workflows/run-store.ts';
import { followProgress } from './progress-follow.ts';
import { contextWhat, progressLine, shortWhat, streamProgress } from './progress-line.ts';
import { progressLogPath } from './progress-log.ts';
import { ProgressPrinter } from './progress-printer.ts';
import { lastProgressLine } from './progress-log.ts';
import { RunActivity } from './run-activity.ts';
import { SecretRedactor } from '../secret-redaction/secret-redaction.ts';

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

function event(what: string, extra: Partial<ProgressEvent> = {}): ProgressEvent {
  return { at: AT, specId: 'ZZ-4', actor: 'developer', step: 'work', what, ...extra };
}

describe('progress', () => {
  it('cli: status shows the meter, the API-price estimate and the time since the last event of each actor and slice', async () => {
    const home = scratchHome();
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: () => {}, redactor: new SecretRedactor() });
    const at = new Date(Date.now() - 65_000);
    printer.event(event('started: session s-1', { at, actor: 'analyst' }));
    printer.event(event('ended: cost $0.42', { at, actor: 'analyst' }));
    printer.event(event('started: session s-2', { at, slice: 'S12', step: 'slice' }));
    printer.event(event(contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }), { at, slice: 'S12', step: 'slice' }));
    const store = new MemoryRunStore();
    await store.put({ ...newSnapshot('ZZ-4', false), actor: 'developer', step: 'slice' });
    const out: string[] = [];
    const deps = { store: () => store, env: { HOME: home }, print: (line: string) => out.push(line), warn: () => {} } as unknown as CliDeps;
    expect(await statusCommand.run(['ZZ-4'], deps)).toBe(EXIT.done);
    expect(out.slice(2).join('\n')).toMatch(
      /^ {2}analyst work · context unknown · API-price estimate \$0\.42 · idle 1m [56]s\n {2}developer\/S12 slice · context 120k of 500k · API-price estimate unknown · idle 1m [56]s$/,
    );
  });

  it('progress: a line holds the time, the actor or slice, the step and what happened', () => {
    expect(progressLine(event('log: work written'))).toBe('2026-12-05 14:02:07 developer work: log: work written');
    expect(progressLine(event('started', { slice: 'S7', step: 'slice' }))).toBe('2026-12-05 14:02:07 developer/S7 slice: started');
    expect(progressLine(event('log: two\nlines', { step: '' }))).toBe('2026-12-05 14:02:07 developer -: log: two lines');
  });

  it('progress: a tool call keeps its first 80 characters, and an end its cost', () => {
    const long = 'x'.repeat(200);
    const call = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: long } }] } };
    const [what] = streamProgress(call);
    expect(shortWhat(what ?? '')).toBe(`tool: ${`Bash {"command":"${long}`.slice(0, 80)}`);
    expect(streamProgress({ type: 'result', total_cost_usd: 0.4213 })).toEqual(['ended: cost $0.42']);
    expect(streamProgress({ type: 'result' })).toEqual(['ended: cost unknown']);
    expect(streamProgress({ type: 'user' })).toEqual([]);
  });

  it('progress: one line per event in the terminal and in the progress log under HOME', () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    expect(path).toBe(join(home, '.local', 'state', 'spec-run', 'ZZ-4.progress.log'));
    const printed: string[] = [];
    const printer = new ProgressPrinter({ logPath: path, print: (line) => printed.push(line), redactor: new SecretRedactor() });
    printer.event(event('started: session s-1'));
    printer.event(event('tool: Read {"file_path":"a.md"}'));
    expect(printed).toEqual([
      '2026-12-05 14:02:07 developer work: started: session s-1',
      '2026-12-05 14:02:07 developer work: tool: Read {"file_path":"a.md"}',
    ]);
    expect(readFileSync(path, 'utf8')).toBe(`${printed.join('\n')}\n`);
  });

  it('progress: lines wait while a prompt shows, and the log gets them at once', () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    const printed: string[] = [];
    const printer = new ProgressPrinter({ logPath: path, print: (line) => printed.push(line), redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.hold();
    printer.event(event('two'));
    printer.hold();
    printer.event(event('three'));
    printer.release();
    expect(printed.map((line) => line.split(': ').at(-1))).toEqual(['one']);
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(3);
    printer.release();
    expect(printed.map((line) => line.split(': ').at(-1))).toEqual(['one', 'two', 'three']);
    printer.release();
    printer.event(event('four'));
    expect(printed).toHaveLength(4);
  });

  it('progress: only the owner may open the progress log and its folder, also a log made 644 before', () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    new ProgressPrinter({ logPath: path, print: () => {}, redactor: new SecretRedactor() }).event(event('started: session s-1'));
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
    const older = progressLogPath(home, 'ZZ-5');
    mkdirSync(dirname(older), { recursive: true });
    writeFileSync(older, 'an old line\n', { mode: 0o644 });
    new ProgressPrinter({ logPath: older, print: () => {}, redactor: new SecretRedactor() }).event(event('started: session s-2'));
    expect(statSync(older).mode & 0o777).toBe(0o600);
  });

  it('progress: a log that cannot be written leaves the terminal lines', () => {
    const home = scratchHome();
    writeFileSync(join(home, '.local'), 'a file where a folder belongs');
    const printed: string[] = [];
    const printer = new ProgressPrinter({ logPath: progressLogPath(home, 'ZZ-4'), print: (line) => printed.push(line), redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.event(event('two'));
    expect(printed.filter((line) => line.startsWith('progress log not written'))).toHaveLength(1);
    expect(printed.filter((line) => line.endsWith('one') || line.endsWith('two'))).toHaveLength(2);
  });

  it('progress: watch prints the last lines, then each new line, until it is stopped', async () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    const printed: string[] = [];
    const stop = new AbortController();
    const following = followProgress({ path, print: (line) => printed.push(line), signal: stop.signal, lines: 2, pollMs: 10 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const printer = new ProgressPrinter({ logPath: path, print: () => {}, redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.event(event('two'));
    await until(() => printed.length === 2);
    appendFileSync(path, 'half a li');
    await new Promise((resolve) => setTimeout(resolve, 30));
    appendFileSync(path, 'ne\n');
    await until(() => printed.length === 3);
    stop.abort();
    await following;
    expect(printed.map((line) => line.split(': ').at(-1))).toEqual(['one', 'two', 'half a line']);

    const again: string[] = [];
    const later = new AbortController();
    const second = followProgress({ path, print: (line) => again.push(line), signal: later.signal, lines: 2, pollMs: 10 });
    await until(() => again.length === 2);
    later.abort();
    await second;
    expect(again.map((line) => line.split(': ').at(-1))).toEqual(['two', 'half a line']);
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

  it('progress: spec-run status names the last progress line of the run', async () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    expect(lastProgressLine(path)).toBeUndefined();
    const printer = new ProgressPrinter({ logPath: path, print: () => {}, redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.event(event('two'));
    expect(lastProgressLine(path)).toBe('2026-12-05 14:02:07 developer work: two');
    const store = new MemoryRunStore();
    const snapshot = { ...newSnapshot('ZZ-4', false), actor: 'developer', step: 'work' };
    await store.put(snapshot);
    const out: string[] = [];
    const deps = { store: () => store, env: { HOME: home }, print: (line: string) => out.push(line), warn: () => {} } as unknown as CliDeps;
    expect(await statusCommand.run(['ZZ-4'], deps)).toBe(EXIT.done);
    expect(out[1]).toBe('  last: 2026-12-05 14:02:07 developer work: two');
    const without: string[] = [];
    await statusCommand.run(['ZZ-4'], { ...deps, env: {}, print: (line: string) => without.push(line) } as CliDeps);
    expect(without).toHaveLength(1);
  });
});

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
