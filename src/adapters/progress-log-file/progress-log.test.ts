import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProgressEvent } from '#engine/values';
import { followProgress } from './progress-follow.ts';
import { progressLine, progressLineFields } from './progress-line.ts';
import { progressLogPath } from './progress-log.ts';
import { ProgressPrinter } from './progress-printer.ts';
import { SecretRedactor } from '#lib/secret-redaction';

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
  return { at: AT, subject: 'ZZ-4', stage: 'developer', step: 'work', what, ...extra };
}

describe('progress', () => {
  it('progress: a line holds the time, the actor or slice, the step and what happened', () => {
    expect(progressLine(progressLineFields(event('log: work written')))).toBe('2026-12-05 14:02:07 developer work: log: work written');
    expect(progressLine(progressLineFields(event('started', { lane: 'S7', step: 'slice' })))).toBe('2026-12-05 14:02:07 developer/S7 slice: started');
    expect(progressLine(progressLineFields(event('log: two\nlines', { step: '' })))).toBe('2026-12-05 14:02:07 developer -: log: two lines');
  });


  it('progress: one line per event in the terminal and in the progress log of the state folder', () => {
    const folder = join(scratchHome(), '.local', 'state', 'spec-run');
    const path = progressLogPath(folder, 'ZZ-4');
    expect(path).toBe(join(folder, 'ZZ-4.progress.log'));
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
    const printer = new ProgressPrinter({ logPath: progressLogPath(join(home, '.local', 'state', 'spec-run'), 'ZZ-4'), print: (line) => printed.push(line), redactor: new SecretRedactor() });
    printer.event(event('one'));
    printer.event(event('two'));
    expect(printed.filter((line) => line.startsWith('progress log not written'))).toHaveLength(1);
    expect(printed.filter((line) => line.endsWith('one') || line.endsWith('two'))).toHaveLength(2);
  });

  it('logged lines: a logged line goes into the progress log as one redacted log: line, and the terminal gets nothing', () => {
    const home = scratchHome();
    const path = progressLogPath(home, 'ZZ-4');
    const printed: string[] = [];
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', 'dummyvalue0123456789abcdef');
    const printer = new ProgressPrinter({ logPath: path, print: (line) => printed.push(line), redactor, now: () => AT });

    printer.logged('view', '(node:7) Warning: dummyvalue0123456789abcdef\nleaked');

    expect(printed).toEqual([]);
    expect(existsSync(path) ? readFileSync(path, 'utf8') : '').toBe('2026-12-05 14:02:07 view -: log: (node:7) Warning: [secret: DUMMY] leaked\n');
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

});

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
