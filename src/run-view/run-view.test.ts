import { PassThrough } from 'node:stream';
import { stripTerminalSequences, type Terminal, Text, type TuiMainScreenRenderState } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import type { TranscriptEvent } from '../core/process-engine/values/index.ts';
import { LineTerminal, ViewTerminal } from '../owner-prompts/owner-terminal.ts';
import { contextWhat, progressLine } from '../run-progress/progress-line.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { lineView } from './line-view.ts';
import { LiveTranscript, STREAM_LINES } from './live-transcript.ts';
import { questionItems } from './owner-dialog.ts';
import { showProgress } from './progress-rows.ts';
import { KEPT_ENTRIES, SCROLLBACK_ENTRIES, Scrollback } from './scrollback.ts';
import { statusText } from './status-line.ts';
import { terminalView } from './terminal-view.ts';

const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`);
const DOWN = '\u001b[B';
const ENTER = '\r';
const ESCAPE = '\u001b';
const SHIFT_TAB = '\u001b[Z';
const CLEAR_SCROLLBACK = '\u001b[3J';
const ALTERNATE_SCREEN = '\u001b[?1049h';
const SHOWN_PREFIX = 5;

class ScreenStandIn implements Terminal {
  written = '';
  #input: (data: string) => void = () => {};
  readonly columns = 120;
  readonly rows = 30;
  readonly kittyProtocolActive = false;

  start(onInput: (data: string) => void): void {
    this.#input = onInput;
  }
  stop(): void {}
  drainInput(): Promise<void> {
    return Promise.resolve();
  }
  write(data: string): void {
    this.written += data;
  }
  moveBy(): void {}
  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(): void {}
  setProgress(): void {}
  setProgramStatus(): void {}

  type(data: string): void {
    for (const key of data.length > 1 && !data.startsWith('\u001b') ? [...data] : [data]) this.#input(key);
  }

  text(): string {
    return stripTerminalSequences(this.written);
  }
}

async function shows(screen: ScreenStandIn, text: string): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!screen.text().includes(text)) {
    if (Date.now() > deadline) expect(screen.text().slice(-2000)).toContain(text);
    await new Promise((next) => setTimeout(next, 5));
  }
}

function trimmed(lines: readonly string[]): string[] {
  return lines.map((line) => stripTerminalSequences(line).trimEnd());
}

function shownPrefix(text: string, secret: string): string | undefined {
  for (let size = secret.length; size >= SHOWN_PREFIX; size -= 1) if (text.includes(secret.slice(0, size))) return secret.slice(0, size);
  return undefined;
}

const AT = new Date(2026, 11, 6, 9, 0, 0);

describe('view', () => {
  it('view: a status line per run, a question with descriptions and allow or deny inline, and owner lines to the run', async () => {
    const screen = new ScreenStandIn();
    const ownerLines: string[] = [];
    const terminal = new ViewTerminal({ specId: 'ZZ-4', view: terminalView({ terminal: screen, promptLine: true, now: () => new Date(AT.getTime() + 12_000), redactor: new SecretRedactor() }) });
    terminal.listen((line) => ownerLines.push(line));
    const progress = showProgress(terminal);
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: 'started: session s-2' }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }) }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'ended: cost $0.42' }), 'ZZ-4');
    await shows(screen, 'ZZ-4 · developer/S12 slice 120k/500k idle 12s');
    await shows(screen, 'analyst work: ended: cost $0.42');
    expect(screen.written).not.toContain(ALTERNATE_SCREEN);

    const stop = new AbortController();
    const question = {
      id: 'Q1',
      text: 'Which store?',
      options: [
        { key: 'B', label: 'DuckDB', description: 'columns, fast for the metrics' },
        { key: 'A', label: 'libSQL', description: 'one file beside the run store' },
      ],
      recommended: 'A',
    };
    const chosen = terminal.choose(question, stop.signal, 'architect');
    await shows(screen, 'architect asks Q1: Which store?');
    await shows(screen, 'one file beside the run store');
    await shows(screen, 'columns, fast for the metrics');
    expect(screen.text().indexOf('A: libSQL (recommended)')).toBeLessThan(screen.text().indexOf('B: DuckDB'));
    expect(screen.text()).toMatch(/A: libSQL \(recommended\) *\r?\n {4}one file beside the run store/);
    await shows(screen, 'other: type your words');
    screen.type(DOWN);
    screen.type(ENTER);
    await shows(screen, 'Enter keeps "DuckDB", or add your words');
    screen.type('for the metrics');
    screen.type(ENTER);
    expect(await chosen).toEqual({ id: 'Q1', key: 'B', words: 'for the metrics' });
    await shows(screen, 'Q1 → B: for the metrics');

    const permission = { tool: 'Bash', inputText: 'git push', inputHash: 'h1', title: 'Push the branch?' };
    const allowed = terminal.allowOrDeny(permission, 5, stop.signal);
    await shows(screen, 'allow or deny, within 5 minutes');
    screen.type(ENTER);
    expect(await allowed).toBe('allow');
    await shows(screen, 'Bash → allow');

    await shows(screen, 'status, help or tell [<actor>] <words>');
    screen.type('status');
    screen.type(ENTER);
    expect(ownerLines).toEqual(['status']);
    await shows(screen, '> status');
    terminal.close();
  });

  it('view: a terminal that is not a TTY gets the lines only', () => {
    const printed: string[] = [];
    const view = lineView((line) => printed.push(line))({ answer: () => {}, ownerLine: () => {} });
    const progress = showProgress(view);
    const line = progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' });
    progress(line);
    view.show({ kind: 'prompt', prompt: { id: 'p1', specId: 'ZZ-4', owner: 'analyst', kind: 'permission', permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' }, minutes: 5 } });
    view.show({ kind: 'text', owner: 'analyst', text: 'not for the line view' });
    view.close();
    expect(printed).toEqual([line]);
  });

  it('view: committed lines reach the scrollback inline, in order, with no screen cleared', async () => {
    const screen = new ScreenStandIn();
    const view = terminalView({ terminal: screen, promptLine: false, redactor: new SecretRedactor() })({ answer: () => {}, ownerLine: () => {} });
    const batches = 5;
    const perBatch = 600;
    for (let batch = 0; batch < batches; batch += 1) {
      for (let count = 0; count < perBatch; count += 1) view.show({ kind: 'line', line: `line ${batch}-${count}` });
      await shows(screen, `line ${batch}-${perBatch - 1}`);
    }
    view.show({ kind: 'text', owner: 'analyst', text: 'The **plan** stands.' });
    view.show({ kind: 'tool-call', owner: 'analyst', id: 't1', name: 'Read', summary: 'src/x.ts' });
    view.show({ kind: 'tool-result', owner: 'analyst', id: 't1', ok: true, summary: 'file' });
    view.show({ kind: 'tool-call', owner: 'analyst', id: 't2', name: 'Bash', summary: 'npm test' });
    view.show({ kind: 'tool-result', owner: 'analyst', id: 't2', ok: false, summary: 'exit 1' });
    await shows(screen, '⎿ error: exit 1');
    view.close();
    const text = screen.text();
    expect(text).toContain('── analyst');
    expect(text).toContain('The plan stands.');
    expect(text.indexOf('● Read(src/x.ts)')).toBeLessThan(text.indexOf('⎿ ok'));
    expect(text.indexOf('⎿ ok')).toBeLessThan(text.indexOf('● Bash(npm test)'));
    expect(text.indexOf('line 0-0')).toBeLessThan(text.indexOf('line 4-599'));
    expect(screen.written).not.toContain(CLEAR_SCROLLBACK);
    expect(screen.written).not.toContain(ALTERNATE_SCREEN);
  });

  it('view: the scrollback drops only entries above the screen, and the render state follows', () => {
    const scrollback = new Scrollback();
    const total = SCROLLBACK_ENTRIES + 1;
    for (let count = 0; count < total; count += 1) scrollback.addChild(new Text(`entry ${count}`, 0, 0));
    expect(scrollback.full()).toBe(true);
    const width = 40;
    const state: TuiMainScreenRenderState = {
      previousLines: [...scrollback.render(width), 'live'],
      previousWidth: width,
      previousHeight: 30,
      cursorRow: total,
      hardwareCursorRow: total,
      maxLinesRendered: total + 1,
      previousViewportTop: total + 1 - 30,
    };
    expect(scrollback.dropAbove(state, width + 1)).toBeUndefined();
    const dropped = scrollback.dropAbove(state, width);
    const gone = total - KEPT_ENTRIES;
    expect(scrollback.size).toBe(KEPT_ENTRIES);
    expect(dropped).toMatchObject({ cursorRow: total - gone, hardwareCursorRow: total - gone, previousViewportTop: total + 1 - 30 - gone });
    expect(dropped?.previousLines).toHaveLength(KEPT_ENTRIES + 1);
    expect(trimmed(dropped?.previousLines.slice(0, 1) ?? [])).toEqual([`entry ${gone}`]);
    expect(new Scrollback().dropAbove(state, width)).toBeUndefined();
  });

  it('view: two owners stream at once, each in its own block of the last lines', () => {
    const committed: string[] = [];
    const transcript = new LiveTranscript({
      redactor: new SecretRedactor(),
      commit: (owner, entries) => committed.push(`${owner}: ${entries.flatMap((entry) => trimmed(entry.render(80))).filter((line) => line !== '').join(' | ')}`),
      label: (owner) => (owner === 'S1' ? 'developer/S1 slice' : `${owner} work`),
    });
    const take = (event: TranscriptEvent) => transcript.take(event);
    take({ kind: 'text-delta', owner: 'analyst', delta: 'alpha one ' });
    take({ kind: 'text-delta', owner: 'S1', delta: 'beta one ' });
    take({ kind: 'text-delta', owner: 'analyst', delta: 'alpha two' });
    take({ kind: 'text-delta', owner: 'S1', delta: 'beta two' });
    take({ kind: 'tool-call', owner: 'S1', id: 't1', name: 'Read', summary: 'a.ts' });
    expect(trimmed(transcript.render(80))).toEqual(['analyst work', 'alpha one alpha', 'developer/S1 slice', 'beta one beta', '● Read(a.ts)']);
    take({ kind: 'text', owner: 'analyst', text: 'alpha one alpha two' });
    take({ kind: 'tool-result', owner: 'S1', id: 't1', ok: true, summary: '' });
    expect(committed).toEqual(['analyst: alpha one alpha two', 'S1: ● Read(a.ts) |   ⎿ ok']);
    expect(trimmed(transcript.render(80))).toEqual(['developer/S1 slice', 'beta one beta']);
    take({ kind: 'text-delta', owner: 'S1', delta: `${Array.from({ length: 20 }, (_, index) => `\n\nline ${index}`).join('')}\n` });
    const block = trimmed(transcript.render(80));
    expect(block).toHaveLength(STREAM_LINES + 1);
    expect(block.at(-1)).toBe('line 19');
    transcript.endAll();
    expect(committed.at(-1)).toContain('line 19');
    expect(transcript.render(80)).toEqual([]);
  });

  it('transcript: the tool calls of a sub-agent show under the call that started it', () => {
    const committed: string[] = [];
    const transcript = new LiveTranscript({
      redactor: new SecretRedactor(),
      commit: (owner, entries) => committed.push(`${owner}: ${entries.flatMap((entry) => trimmed(entry.render(80))).join(' | ')}`),
      label: (owner) => `${owner} work`,
    });
    transcript.take({ kind: 'tool-call', owner: 'analyst', id: 'task-1', name: 'Task', summary: 'find the callers' });
    for (const [id, summary] of [['s1', 'TODO'], ['s2', 'src'], ['s3', 'a.ts'], ['s4', 'b.ts']]) {
      transcript.take({ kind: 'tool-call', owner: 'analyst', id: id ?? '', name: 'Grep', summary: summary ?? '', parent: 'task-1' });
    }
    expect(trimmed(transcript.render(80))).toEqual(['analyst work', '● Task(find the callers)', '  ↳ Grep(src)', '  ↳ Grep(a.ts)', '  ↳ Grep(b.ts)']);
    transcript.take({ kind: 'tool-result', owner: 'analyst', id: 'task-1', ok: true, summary: 'found' });
    transcript.take({ kind: 'tool-call', owner: 'analyst', id: 's5', name: 'Read', summary: 'late.ts', parent: 'task-1' });
    expect(committed).toEqual(['analyst: ● Task(find the callers) |   ⎿ ok', 'analyst:   ↳ Read(late.ts)']);
    expect(transcript.render(80)).toEqual([]);
  });

  it('redaction: a streamed secret shows no prefix in any frame, and Markdown never spells a secret', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const token = `ghp_${'a1'.repeat(18)}`;
    const bearer = 'Bearer abcdefghijklmnopqrstuvwx';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    redactor.remember('PASS', 'hunter_two_42x');
    const committed: string[] = [];
    const transcript = new LiveTranscript({ redactor, commit: (_owner, entries) => committed.push(...entries.flatMap((entry) => trimmed(entry.render(80)))), label: (owner) => owner });
    const text = `The key is ${secret}, the token ${token} and ${bearer}. Done\n`;
    for (const character of text) {
      transcript.take({ kind: 'text-delta', owner: 'analyst', delta: character });
      const frame = trimmed(transcript.render(80)).join('\n');
      for (const value of [secret, token, bearer]) expect(shownPrefix(frame, value)).toBeUndefined();
    }
    expect(trimmed(transcript.render(80)).join(' ')).toContain('The key is [secret: DUMMY], the token [secret: ghp_] and [secret: bearer] Done');

    transcript.take({ kind: 'text-delta', owner: 'S1', delta: 'pass is hunter\\_two\\_42x ok\n' });
    const live = trimmed(transcript.render(80)).join('\n');
    expect(live).not.toContain('hunter_two_42x');
    expect(live).toContain('pass is hunter\\_two\\_42x ok');
    transcript.take({ kind: 'text', owner: 'S1', text: '**pass** is hunter\\_two\\_42x' });
    transcript.endAll();
    expect(committed.join('\n')).not.toContain('hunter_two_42x');
    expect(committed).toContain('**pass** is hunter\\_two\\_42x');
  });

  it('redaction: a secret split across two deltas never shows, live or in the scrollback', async () => {
    const secret = 'dummyvalue0123456789abcdef';
    const token = `ghp_${'a1'.repeat(18)}`;
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    const screen = new ScreenStandIn();
    const terminal = new ViewTerminal({ view: terminalView({ terminal: screen, promptLine: false, redactor }) });
    const parts = [`The key is ${secret.slice(0, 13)}`, `${secret.slice(13)} and ${token.slice(0, 20)}`, `${token.slice(20)}. Done`];
    for (const delta of parts) {
      terminal.transcript({ kind: 'text-delta', owner: 'analyst', delta });
      await new Promise((next) => setTimeout(next, 30));
    }
    await shows(screen, '[secret: DUMMY]');
    await shows(screen, '[secret: ghp_]');
    terminal.transcript({ kind: 'text', owner: 'analyst', text: parts.join('') });
    terminal.close();
    expect(screen.written).not.toContain(secret);
    expect(screen.written).not.toContain(token);
    expect(screen.text()).toContain('The key is [secret: DUMMY] and [secret: ghp_]. Done');
  });

  it('controls: Esc interrupts the one working actor or offers a list, Shift+Tab switches the mode, and an interrupt asks for words, ignoring Esc for 400 ms', async () => {
    const screen = new ScreenStandIn();
    const interrupted: string[] = [];
    let switched = 0;
    let clock = AT.getTime();
    const terminal = new ViewTerminal({ specId: 'ZZ-4', view: terminalView({ terminal: screen, promptLine: true, now: () => new Date(clock), redactor: new SecretRedactor() }) });
    terminal.control({
      interrupt: (owner) => {
        interrupted.push(owner);
        return `interrupting ${owner}`;
      },
      switchMode: () => {
        switched += 1;
        return 'mode: auto, from the next actor launch';
      },
    });
    terminal.showMode('ask');
    const progress = showProgress(terminal);
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' }), 'ZZ-4');
    await shows(screen, 'ZZ-4 · mode ask · analyst work');
    await shows(screen, 'Esc interrupts, Shift+Tab mode');
    screen.type(ESCAPE);
    expect(interrupted).toEqual(['analyst']);
    await shows(screen, 'interrupting analyst');
    screen.type(SHIFT_TAB);
    expect(switched).toBe(1);
    terminal.showMode('auto');
    await shows(screen, 'ZZ-4 · mode auto · analyst work');

    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S1', step: 'slice', what: 'started: session s-2' }), 'ZZ-4');
    screen.type(ESCAPE);
    await shows(screen, 'Interrupt which actor? Esc closes this list.');
    screen.type(ESCAPE);
    expect(interrupted).toEqual(['analyst']);
    screen.type(ESCAPE);
    screen.type(DOWN);
    screen.type(DOWN);
    screen.type(ENTER);
    expect(interrupted).toEqual(['analyst', 'analyst', 'S1']);

    const words = terminal.words('analyst', new AbortController().signal);
    await shows(screen, 'You interrupted analyst. Your words for analyst:');
    screen.type('check the cache');
    screen.type(ENTER);
    expect(await words).toBe('check the cache');
    await shows(screen, 'analyst → check the cache');
    const none = terminal.words('analyst', new AbortController().signal);
    await shows(screen, 'Enter alone or Esc lets it go on');
    let answered = false;
    void none.then(() => {
      answered = true;
    });
    clock += 399;
    screen.type(ESCAPE);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    clock += 1;
    screen.type(ESCAPE);
    expect(await none).toBe('');
    await shows(screen, 'analyst → go on');
    terminal.close();
  });

  it('question: options carry their description, the recommended one first and marked, then other', () => {
    const items = questionItems({
      id: 'D1',
      text: 'Which?',
      options: [
        { key: 'A', label: 'one' },
        { key: 'B', label: 'two', description: 'the cheaper one' },
      ],
      recommended: 'B',
    });
    expect(items).toEqual([
      { value: 'B', label: 'B: two (recommended)', description: 'the cheaper one' },
      { value: 'A', label: 'A: one' },
      { value: 'other', label: 'other: type your words' },
    ]);
  });

  it("question: options show the owner's label and description when the question carries them", () => {
    const items = questionItems({
      id: 'D1',
      text: 'Which?',
      ownerText: 'Który?',
      options: [
        { key: 'A', label: 'one', ownerLabel: 'jeden' },
        { key: 'B', label: 'two', ownerLabel: 'dwa', description: 'the cheaper one', ownerDescription: 'tańszy' },
      ],
      recommended: 'B',
    });
    expect(items).toEqual([
      { value: 'B', label: 'B: dwa (recommended)', description: 'tańszy' },
      { value: 'A', label: 'A: jeden' },
      { value: 'other', label: 'other: type your words' },
    ]);
  });

  it("question: the inline view asks in the owner's language and Enter keeps the record's label as the words", async () => {
    const screen = new ScreenStandIn();
    const terminal = new ViewTerminal({ specId: 'ZZ-4', view: terminalView({ terminal: screen, promptLine: false, redactor: new SecretRedactor() }) });
    const question = {
      id: 'Q1',
      text: '#### Q1 — Which store?',
      ownerText: 'Który magazyn?',
      options: [{ key: 'A', label: 'one file', ownerLabel: 'jeden plik', description: 'beside the run store', ownerDescription: 'obok magazynu przebiegu' }],
      recommended: 'A',
    };
    const chosen = terminal.choose(question, new AbortController().signal, 'architect');
    await shows(screen, 'architect asks Q1: Który magazyn?');
    await shows(screen, 'A: jeden plik (recommended)');
    await shows(screen, 'obok magazynu przebiegu');
    expect(screen.text()).not.toContain('Which store');
    screen.type(ENTER);
    await shows(screen, 'Enter keeps "jeden plik", or add your words');
    screen.type(ENTER);
    expect(await chosen).toEqual({ id: 'Q1', key: 'A', words: 'one file' });
    await shows(screen, 'Q1 → A: jeden plik');
    expect(screen.text()).not.toContain('Q1 → A: one file');
    terminal.close();
  });

  it('question: the answer line reaches the scrollback only when the run took the answer', async () => {
    const screen = new ScreenStandIn();
    const answered: string[] = [];
    const view = terminalView({ terminal: screen, promptLine: false, redactor: new SecretRedactor() })({ answer: (id) => answered.push(id), ownerLine: () => {} });
    view.show({ kind: 'prompt', prompt: { id: 'p1', specId: 'ZZ-4', owner: 'developer', kind: 'permission', permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' }, minutes: 5 } });
    await shows(screen, 'allow or deny, within 5 minutes');
    screen.type(ENTER);
    expect(answered).toEqual(['p1']);
    await new Promise((next) => setTimeout(next, 50));
    expect(screen.text()).not.toContain('Bash → allow');
    view.show({ kind: 'prompt-closed', id: 'p1' });
    await shows(screen, 'Bash → allow');
    view.close();
  });

  it('status: the spec, each actor with its step, context, cost and idle time, and the time since the view opened', () => {
    const rows = [
      { owner: 'analyst', actor: 'analyst', step: 'work', usedTokens: 1_500, limitTokens: 160_000, costUsd: 0.42 },
      { owner: 'S1', actor: 'developer', slice: 'S1', step: 'slice', lastEventAt: AT },
    ];
    expect(statusText({ specId: 'ZZ-4', rows, elapsedMs: 65_000, now: AT.getTime() + 12_000 })).toBe('ZZ-4 · analyst work 2k/160k $0.42 · developer/S1 slice idle 12s · 1m 5s');
    expect(statusText({ specId: undefined, rows: [], elapsedMs: 0, now: 0 })).toBe('0s');
  });

  it('redaction: a permission prompt shows redacted and without control characters, in lines and in the view', async () => {
    const token = `ghp_${'a1'.repeat(18)}`;
    const permission = { tool: 'Bash', inputText: `echo ${token} \u001b]52;c;aGVsbG8=\u0007 \u009b31m`, inputHash: 'h1', title: 'Run \u0007it?' };
    const input = new PassThrough();
    const output = new PassThrough();
    let printed = '';
    output.on('data', (chunk) => {
      printed += String(chunk);
    });
    const lines = new LineTerminal(input, output, new SecretRedactor());
    const denied = lines.allowOrDeny(permission, 5, new AbortController().signal);
    input.write('deny\n');
    expect(await denied).toBe('deny');
    lines.close();

    const screen = new ScreenStandIn();
    const view = new ViewTerminal({ view: terminalView({ terminal: screen, promptLine: false, redactor: new SecretRedactor() }) });
    const allowed = view.allowOrDeny(permission, 5, new AbortController().signal);
    await shows(screen, 'allow or deny, within 5 minutes');
    screen.type(ENTER);
    expect(await allowed).toBe('allow');
    view.close();

    for (const shown of [printed, screen.written]) {
      expect(shown).not.toContain(token);
      expect(shown).not.toContain('\u001b]52;');
      expect(shown).not.toContain('\u009b');
    }
    expect(printed).not.toMatch(CONTROL);
  });
});
