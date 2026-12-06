import { PassThrough } from 'node:stream';
import { stripTerminalSequences, type Terminal } from '@earendil-works/pi-tui';
import { SecretRedactor } from '../secret-redaction/secret-redaction.ts';
import { describe, expect, it } from 'vitest';
import { LineTerminal, ViewTerminal } from '../owner-prompts/owner-terminal.ts';
import { contextWhat, progressLine } from '../run-progress/progress-line.ts';
import { lineView } from './line-view.ts';
import { showProgress } from './progress-rows.ts';
import { terminalView, VIEW_LINES, ViewLines } from './terminal-view.ts';

const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`);
const DOWN = '\u001b[B';
const ENTER = '\r';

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

const AT = new Date(2026, 11, 6, 9, 0, 0);

describe('view', () => {
  it('view: rows per actor and slice, a question and allow or deny inside the view, and owner lines to the run', async () => {
    const screen = new ScreenStandIn();
    const ownerLines: string[] = [];
    const terminal = new ViewTerminal({ specId: 'ZZ-4', view: terminalView({ terminal: screen, promptLine: true, now: () => new Date(AT.getTime() + 12_000), redactor: new SecretRedactor() }) });
    terminal.listen((line) => ownerLines.push(line));
    const progress = showProgress(terminal);
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' }));
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: 'started: session s-2' }));
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }) }));
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'ended: cost $0.42' }));
    await shows(screen, 'developer/S12 slice · context 120k of 500k · API-price estimate unknown · idle 12s');
    await shows(screen, 'analyst work: ended: cost $0.42');

    const stop = new AbortController();
    const question = { id: 'Q1', text: 'Which store?', options: [{ key: 'A', label: 'libSQL' }, { key: 'B', label: 'DuckDB' }], recommended: 'A' };
    const chosen = terminal.choose(question, stop.signal);
    await shows(screen, 'Which store?');
    screen.type(DOWN);
    screen.type(ENTER);
    await shows(screen, 'Enter keeps "DuckDB", or add your words');
    screen.type('for the metrics');
    screen.type(ENTER);
    expect(await chosen).toEqual({ id: 'Q1', key: 'B', words: 'for the metrics' });

    const permission = { tool: 'Bash', inputText: 'git push', inputHash: 'h1', title: 'Push the branch?' };
    const allowed = terminal.allowOrDeny(permission, 5, stop.signal);
    await shows(screen, 'allow or deny, within 5 minutes');
    screen.type(ENTER);
    expect(await allowed).toBe('allow');

    screen.type('status');
    screen.type(ENTER);
    expect(ownerLines).toEqual(['status']);
    terminal.close();
  });

  it('view: a terminal that is not a TTY gets the lines only', () => {
    const printed: string[] = [];
    const view = lineView((line) => printed.push(line))({ answer: () => {}, ownerLine: () => {} });
    const progress = showProgress(view);
    const line = progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' });
    progress(line);
    view.show({ kind: 'prompt', prompt: { id: 'p1', specId: 'ZZ-4', owner: 'analyst', kind: 'permission', permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' }, minutes: 5 } });
    view.close();
    expect(printed).toEqual([line]);
  });

  it('view: the line area keeps the last lines only', () => {
    const lines = new ViewLines();
    for (let count = 0; count <= VIEW_LINES; count += 1) lines.add(`line ${count}`);
    const shown = lines.render(80);
    expect(shown).toHaveLength(VIEW_LINES);
    expect(shown[0]).toBe('line 1');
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
