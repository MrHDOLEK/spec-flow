import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { LineChannel, lineView, ViewChannel } from './index.ts';
import { contextWhat } from '#engine/values';
import { lineOrigin, progressLine, showProgress } from '#adapters/progress-log-file';
import { SecretRedactor } from '#lib/secret-redaction';
import { statusText } from './status-line.ts';
import { DOWN, ENTER, ESCAPE, ScreenStandIn, SHIFT_TAB, shows } from './screen-stand-in.fixture.ts';
import { terminalView } from './terminal-view.ts';

const CONTROL = new RegExp(`[${String.fromCharCode(0)}-${String.fromCharCode(8)}${String.fromCharCode(0x0b)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`);
const CLEAR_SCROLLBACK = '\u001b[3J';
const ALTERNATE_SCREEN = '\u001b[?1049h';

const AT = new Date(2026, 11, 6, 9, 0, 0);

describe('view', () => {
  it('view: a status line per run, a question with descriptions and allow or deny inline, and owner lines to the run', async () => {
    const screen = new ScreenStandIn();
    const ownerLines: string[] = [];
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => new Date(AT.getTime() + 12_000), redactor: new SecretRedactor() }) });
    terminal.listen((line) => ownerLines.push(line));
    const progress = showProgress(terminal);
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: 'started: session s-2' }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: 'S12', step: 'slice', what: contextWhat({ usedTokens: 120_000, limitTokens: 500_000 }) }), 'ZZ-4');
    progress(progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'ended: cost $0.42' }), 'ZZ-4');
    await shows(screen, '● developer/S12 slice 120k/500k idle 12s · ZZ-4 · 0s');
    await shows(screen, '09:00 analyst ended · $0.42');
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
    await shows(screen, '? architect asks');
    await shows(screen, 'Q1: Which store?');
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
    await shows(screen, '? permission to use Bash · within 5 minutes');
    screen.type(ENTER);
    expect(await allowed).toBe('allow');
    await shows(screen, 'Bash → allow');

    await shows(screen, 'status, help or tell [<actor>] <words>');
    screen.type('status');
    screen.type(ENTER);
    expect(ownerLines).toEqual(['status']);
    await shows(screen, '› status');
    terminal.close();
  });

  it('view: the view calls opened when it starts and closed when it closes', () => {
    const calls: string[] = [];
    const view = terminalView({ lineOrigin, terminal: new ScreenStandIn(), promptLine: false, redactor: new SecretRedactor(), opened: () => calls.push('opened'), closed: () => calls.push('closed') })({ answer: () => {}, idleLine: () => {} });
    const atStart = [...calls];

    view.close();

    expect({ atStart, calls }).toEqual({ atStart: ['opened'], calls: ['opened', 'closed'] });
  });

  it('view: a terminal that is not a TTY gets the lines only', () => {
    const printed: string[] = [];
    const view = lineView((line) => printed.push(line))({ answer: () => {}, idleLine: () => {} });
    const progress = showProgress(view);
    const line = progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what: 'started: session s-1' });
    progress(line);
    view.show({ kind: 'prompt', prompt: { id: 'p1', subject: 'ZZ-4', agentKey: 'analyst', kind: 'permission', permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' }, minutes: 5 } });
    view.show({ kind: 'text', agentKey: 'analyst', text: 'not for the line view' });
    view.close();
    expect(printed).toEqual([line]);
  });

  it('view: committed lines reach the scrollback inline, in order, with no screen cleared', async () => {
    const screen = new ScreenStandIn();
    const view = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() })({ answer: () => {}, idleLine: () => {} });
    const batches = 5;
    const perBatch = 600;
    for (let batch = 0; batch < batches; batch += 1) {
      for (let count = 0; count < perBatch; count += 1) view.show({ kind: 'line', line: `line ${batch}-${count}` });
      await shows(screen, `line ${batch}-${perBatch - 1}`);
    }
    view.show({ kind: 'text', agentKey: 'analyst', text: 'The **plan** stands.' });
    view.show({ kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Read', shortForm: 'src/x.ts' });
    view.show({ kind: 'tool-result', agentKey: 'analyst', id: 't1', ok: true, shortForm: 'file' });
    view.show({ kind: 'tool-call', agentKey: 'analyst', id: 't2', name: 'Bash', shortForm: 'npm test' });
    view.show({ kind: 'tool-result', agentKey: 'analyst', id: 't2', ok: false, shortForm: 'exit 1' });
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

  it('redaction: a secret split across two deltas never shows, live or in the scrollback', async () => {
    const secret = 'dummyvalue0123456789abcdef';
    const token = `ghp_${'a1'.repeat(18)}`;
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    const screen = new ScreenStandIn();
    const terminal = new ViewChannel({ view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor }) });
    const parts = [`The key is ${secret.slice(0, 13)}`, `${secret.slice(13)} and ${token.slice(0, 20)}`, `${token.slice(20)}. Done`];
    for (const delta of parts) {
      terminal.transcript({ kind: 'text-delta', agentKey: 'analyst', delta });
      await new Promise((next) => setTimeout(next, 30));
    }
    await shows(screen, '[secret: DUMMY]');
    await shows(screen, '[secret: ghp_]');
    terminal.transcript({ kind: 'text', agentKey: 'analyst', text: parts.join('') });
    terminal.close();
    expect(screen.written).not.toContain(secret);
    expect(screen.written).not.toContain(token);
    expect(screen.text()).toContain('The key is [secret: DUMMY] and [secret: ghp_]. Done');
  });

  it('controls: the terminal view wires terminalKeys, so Esc interrupts the one working actor or offers a list, and Shift+Tab switches the mode', async () => {
    const screen = new ScreenStandIn();
    const interrupted: string[] = [];
    let switched = 0;
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => AT, redactor: new SecretRedactor() }) });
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
    await shows(screen, '● analyst work idle 0s · ZZ-4 · mode ask');
    await shows(screen, 'Esc interrupts, Shift+Tab mode');
    screen.type(ESCAPE);
    expect(interrupted).toEqual(['analyst']);
    await shows(screen, 'interrupting analyst');
    screen.type(SHIFT_TAB);
    expect(switched).toBe(1);
    terminal.showMode('auto');
    await shows(screen, '● analyst work idle 0s · ZZ-4 · mode auto');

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
    terminal.close();
  });

  it('controls: Esc with only the side turn busy interrupts the reply key', async () => {
    const screen = new ScreenStandIn();
    const interrupted: string[] = [];
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => AT, redactor: new SecretRedactor(), replyKey: 'desk' }) });
    terminal.control({
      interrupt: (owner) => {
        interrupted.push(owner);
        return `interrupting ${owner}`;
      },
      switchMode: () => 'mode: auto',
    });
    terminal.showSideTurn(true);
    await shows(screen, '◆ desk answering');

    screen.type(ESCAPE);

    expect(interrupted).toEqual(['desk']);
    terminal.close();
  });

  it('words: the terminal view asks for words after an interrupt, and ignores Esc for 400 ms after the prompt shows', async () => {
    const screen = new ScreenStandIn();
    let clock = AT.getTime();
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: true, now: () => new Date(clock), redactor: new SecretRedactor() }) });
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

  it("question: the inline view asks in the owner's language and Enter keeps the record's label as the words", async () => {
    const screen = new ScreenStandIn();
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() }) });
    const question = {
      id: 'Q1',
      text: '#### Q1 — Which store?',
      humanText: 'Który magazyn?',
      options: [{ key: 'A', label: 'one file', humanLabel: 'jeden plik', description: 'beside the run store', humanDescription: 'obok magazynu przebiegu' }],
      recommended: 'A',
    };
    const chosen = terminal.choose(question, new AbortController().signal, 'architect');
    await shows(screen, '? architect asks');
    await shows(screen, 'Q1: Który magazyn?');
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

  it('dialog asks words at once for a discovery question', async () => {
    const screen = new ScreenStandIn();
    const terminal = new ViewChannel({ subject: 'ZZ-4', view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() }) });
    const chosen = terminal.choose({ id: 'D1', text: '### D1 — Who reads the report?', options: [] }, new AbortController().signal, 'analyst');
    await shows(screen, '? analyst asks');
    await shows(screen, 'D1: ### D1 — Who reads the report?');
    await shows(screen, 'Your words:');
    expect(screen.text()).not.toContain('other: type your words');
    screen.type(ENTER);
    await shows(screen, 'An answer needs words. Type it again.');
    screen.type('the accountant');
    screen.type(ENTER);
    expect(await chosen).toEqual({ id: 'D1', key: 'other', words: 'the accountant' });
    terminal.close();
  });

  it('line channel asks words at once for a discovery question', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineChannel(input, output, new SecretRedactor());
    const chosen = terminal.choose({ id: 'D1', text: '### D1 — Who reads the report?', options: [] }, new AbortController().signal);
    await new Promise((next) => setImmediate(next));
    expect(shown).toBe('\n### D1 — Who reads the report?\nYour words: ');
    input.write('\n');
    input.write('the accountant\n');
    expect(await chosen).toEqual({ id: 'D1', key: 'other', words: 'the accountant' });
    expect(shown).toContain('An answer needs words. Type it again.\nYour words: ');
    terminal.close();
  });

  it('question: the answer line reaches the scrollback only when the run took the answer', async () => {
    const screen = new ScreenStandIn();
    const answered: string[] = [];
    const view = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() })({ answer: (id) => answered.push(id), idleLine: () => {} });
    view.show({ kind: 'prompt', prompt: { id: 'p1', subject: 'ZZ-4', agentKey: 'developer', kind: 'permission', permission: { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' }, minutes: 5 } });
    await shows(screen, '? developer asks to use Bash · within 5 minutes');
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
      { agentKey: 'analyst', stage: 'analyst', step: 'work', usedTokens: 1_500, limitTokens: 160_000, costUsd: 0.42 },
      { agentKey: 'S1', stage: 'developer', lane: 'S1', step: 'slice', lastEventAt: AT },
    ];
    expect(statusText({ subjectId: 'ZZ-4', rows, elapsedMs: 65_000, now: AT.getTime() + 12_000 })).toBe('● analyst work 2k/160k $0.42 · ● developer/S1 slice idle 12s · ZZ-4 · 1m 5s');
    expect(statusText({ subjectId: undefined, rows: [], elapsedMs: 0, now: 0 })).toBe('0s');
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
    const lines = new LineChannel(input, output, new SecretRedactor());
    const denied = lines.allowOrDeny(permission, 5, new AbortController().signal);
    input.write('deny\n');
    expect(await denied).toBe('deny');
    lines.close();

    const screen = new ScreenStandIn();
    const view = new ViewChannel({ view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() }) });
    const allowed = view.allowOrDeny(permission, 5, new AbortController().signal);
    await shows(screen, 'within 5 minutes');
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

describe('state signs', () => {
  it('state signs: the view passes a redacted state to the terminal', () => {
    const screen = new ScreenStandIn();
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', 'dummyvalue0123456789abcdef');
    const terminal = new ViewChannel({ view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor, app: 'spec-run' }) });

    terminal.showState({ state: 'blocked', kind: 'question', text: 'ZZ-4 analyst: dummyvalue0123456789abcdef' });
    terminal.close();

    expect(screen.statuses).toEqual([{ state: 'blocked', kind: 'question', app: 'spec-run', message: 'ZZ-4 analyst: [secret: DUMMY]' }]);
  });

  it('state signs: msg shows no secret value and keeps its fields', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const token = `ghp_${'a1'.repeat(18)}`;
    const screen = new ScreenStandIn();
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    const view = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor, app: 'spec-run' })({ answer: () => {}, idleLine: () => {} });

    view.showState?.({ state: 'blocked', kind: 'permission', text: `ZZ-4 developer: Bash curl -H key=${secret};b:c ${token}` });
    view.close();

    const message = screen.statuses[0]?.message ?? '';
    expect(message).not.toContain(secret);
    expect(message).not.toContain(token);
    expect(message).toBe('ZZ-4 developer: Bash curl -H key=[secret: DUMMY];b:c [secret: ghp_]');
  });

  it('state signs: no state after the view closes', () => {
    const screen = new ScreenStandIn();
    let built = 0;
    const factory = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor(), app: 'spec-run' });
    const opened = new ViewChannel({
      view: (prompts) => {
        built += 1;
        return factory(prompts);
      },
    });
    const neverOpened = new ViewChannel({
      view: (prompts) => {
        built += 1;
        return factory(prompts);
      },
    });
    opened.print('started');
    opened.close();
    neverOpened.close();

    opened.showState({ state: 'done', text: 'ZZ-4 done' });
    neverOpened.showState({ state: 'done', text: 'ZZ-4 done' });

    expect(built).toBe(1);
    expect(screen.statuses).toEqual([]);
  });
});

describe('title view', () => {
  it('title view: the channel passes the redacted title to the terminal', () => {
    const screen = new ScreenStandIn();
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', 'dummyvalue0123456789abcdef');
    const terminal = new ViewChannel({ view: terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor }) });

    terminal.showTitle('ZZ-4 · dummyvalue0123456789abcdef');

    expect(screen.titles).toEqual(['ZZ-4 · [secret: DUMMY]']);
    terminal.close();
  });

  it('title view: a title event, as attach gets it, sets the title and adds no line to the scrollback', async () => {
    const screen = new ScreenStandIn();
    const view = terminalView({ lineOrigin, terminal: screen, promptLine: false, redactor: new SecretRedactor() })({ answer: () => {}, idleLine: () => {} });

    view.show({ kind: 'line', line: 'before the title' });
    view.show({ kind: 'title', text: 'ZZ-4 · fix login' });
    view.show({ kind: 'line', line: 'after the title' });
    await shows(screen, 'after the title');
    view.close();

    expect(screen.titles).toEqual(['ZZ-4 · fix login', '']);
    expect(screen.written).not.toContain('fix login');
  });

  it('title view: a view that set a title sets an empty title at its close, and a view that set none sets none', () => {
    const titled = new ScreenStandIn();
    const untitled = new ScreenStandIn();
    const first = new ViewChannel({ view: terminalView({ lineOrigin, terminal: titled, promptLine: false, redactor: new SecretRedactor() }) });
    const second = new ViewChannel({ view: terminalView({ lineOrigin, terminal: untitled, promptLine: false, redactor: new SecretRedactor() }) });

    first.showTitle('ZZ-4');
    first.close();
    first.showTitle('ZZ-4 · too late');
    second.print('started');
    second.close();

    expect([titled.titles, untitled.titles]).toEqual([['ZZ-4', ''], []]);
  });

  it('title view: the line view ignores a title event', () => {
    const printed: string[] = [];
    const view = lineView((line) => printed.push(line))({ answer: () => {}, idleLine: () => {} });

    view.show({ kind: 'title', text: 'ZZ-4 · fix login' });
    view.close();

    expect(printed).toEqual([]);
  });
});
