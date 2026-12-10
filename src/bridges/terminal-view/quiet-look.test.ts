import { Text, visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { progressLine, readProgressLine, showProgress } from '#adapters/progress-log-file';
import type { ViewRow } from '#engine/values';
import { SecretRedactor } from '#lib/secret-redaction';
import { BarredBlock } from './barred-block.ts';
import { FixedLine } from './fixed-line.ts';
import { LiveTranscript, STREAM_LINES } from './live-transcript.ts';
import { trimmed } from './rendered-lines.fixture.ts';
import { OptionList, questionItems } from './request-dialog.ts';
import { ENTER, ScreenStandIn, settled, shows } from './screen-stand-in.fixture.ts';
import { terminalView } from './terminal-view.ts';
import { ViewChannel } from './view-channel.ts';

const AT = new Date(2026, 11, 6, 9, 0, 0);
const REPLY_KEY = 'desk';
const ELLIPSIS = '...';
const COLOUR_CODES = ['\u001b[94m', '\u001b[35m', '\u001b[33m', '\u001b[32m', '\u001b[36m', '\u001b[31m'];
const ROWS = /\r?\n/;
const SHOWN_KINDS = { 'told, waiting: ': 'gets your words at its next tool call: ' };

type QuietPlace = { screen: ScreenStandIn; channel: ViewChannel; progress: (line: string) => void; clock: { at: number } };

function quietOrigin(line: string) {
  const read = readProgressLine(line);
  if (!read) return undefined;
  const place = { agentKey: read.slice ?? read.actor, what: read.what, at: read.at, stage: read.actor };
  return read.slice === undefined ? place : { ...place, lane: read.slice };
}

function roleName(row: ViewRow): string {
  return row.lane ? `developer ${row.lane.slice(1)}` : row.stage;
}

function quietPlace(columns = 120, noColor = false): QuietPlace {
  const screen = new ScreenStandIn(columns);
  const clock = { at: AT.getTime() + 12_000 };
  const view = terminalView({ lineOrigin: quietOrigin, terminal: screen, promptLine: true, now: () => new Date(clock.at), redactor: new SecretRedactor(), replyKey: REPLY_KEY, whoText: roleName, shownKinds: SHOWN_KINDS, noColor });
  const channel = new ViewChannel({ subject: 'ZZ-4', view });
  channel.listen(() => {});
  const shown = showProgress(channel);
  return { screen, channel, progress: (line) => shown(line, 'ZZ-4'), clock };
}

function analystLine(what: string): string {
  return progressLine({ at: AT, specId: 'ZZ-4', actor: 'analyst', step: 'work', what });
}

function sliceLine(lane: string, what: string): string {
  return progressLine({ at: AT, specId: 'ZZ-4', actor: 'developer', slice: lane, step: 'slice', what });
}

function unanswered(asked: Promise<unknown>): void {
  asked.catch(() => {});
}

function shownRows(screen: ScreenStandIn): string[] {
  return screen.text().split(ROWS);
}

describe('quiet look', () => {
  it('quiet look: a started: line shows as 09:00 analyst started', async () => {
    const { screen, channel, progress } = quietPlace();

    progress(analystLine('started: session s-1'));

    await shows(screen, '09:00 analyst started');
    expect(screen.text()).not.toContain('started: session');
    channel.close();
  });

  it('quiet look: a line of a shown kind shows with the text that the kind names', async () => {
    const { screen, channel, progress } = quietPlace();

    progress(analystLine('told, waiting: also read ADR_0003'));

    await shows(screen, '09:00 analyst gets your words at its next tool call: also read ADR_0003');
    expect(screen.text()).not.toContain('told, waiting');
    channel.close();
  });

  it('quiet look: an ended: line shows as ended · $0.84, with no done sign', async () => {
    const { screen, channel, progress } = quietPlace();
    progress(analystLine('started: session s-1'));

    progress(analystLine('ended: cost $0.84'));

    await shows(screen, '09:00 analyst ended · $0.84');
    await settled();
    expect(screen.text()).not.toContain('✓');
    channel.close();
  });

  it('quiet look: a done event shows ✓ and the agent on the status line for 60 seconds', async () => {
    const { screen, channel, progress, clock } = quietPlace();
    progress(analystLine('started: session s-1'));
    progress(analystLine('ended: cost $0.84'));

    channel.showDone('analyst');

    await shows(screen, 'ZZ-4 · ✓ analyst done · 0s');
    clock.at += 60_000;
    const from = screen.mark();
    channel.print('later');
    await shows(screen, 'ZZ-4 · 1m 0s', from);
    expect(screen.text(from)).not.toContain('✓');
    channel.close();
  });

  it('quiet look: at 80 columns, the status line keeps ? developer 2 waiting for you', async () => {
    const { screen, channel, progress } = quietPlace(80);
    for (const lane of ['S1', 'S2', 'S3']) progress(sliceLine(lane, 'started: session s-1'));
    progress(analystLine('started: session s-4'));

    unanswered(channel.allowOrDeny({ tool: 'Bash', inputText: 'ls', inputHash: 'h1', title: '' }, 10, new AbortController().signal, 'S2'));

    await shows(screen, '? developer 2 waiting for you · ● developer 1 slice');
    channel.close();
  });

  it("quiet look: the owner's line starts with ›", async () => {
    const { screen, channel } = quietPlace();
    await shows(screen, 'Shift+Tab mode');

    screen.type('how far is it?');
    screen.type(ENTER);

    await shows(screen, '› how far is it?');
    channel.close();
  });

  it('quiet look: a reply of the side turn shows under ◆ desk, each row behind │', async () => {
    const { screen, channel } = quietPlace();

    channel.transcript({ kind: 'text', agentKey: REPLY_KEY, text: 'The analyst works on D2.\n\nNothing waits for you.' });

    await shows(screen, '◆ desk');
    await shows(screen, '│ The analyst works on D2.');
    await shows(screen, '│ Nothing waits for you.');
    expect(screen.text()).not.toContain('── desk');
    channel.close();
  });

  it('quiet look: the permission prompt asks with ? and the role, and keeps the whole input line', async () => {
    const { screen, channel, progress } = quietPlace();
    progress(sliceLine('S2', 'started: session s-2'));

    unanswered(channel.allowOrDeny({ tool: 'Bash', inputText: 'git push origin SF-7', inputHash: 'h1', title: 'Push the branch?' }, 10, new AbortController().signal, 'S2'));

    await shows(screen, '? developer 2 asks to use Bash · within 10 minutes');
    await shows(screen, 'Bash: git push origin SF-7 (input h1)');
    await shows(screen, '↑ ↓ choose · Enter answers');
    channel.close();
  });

  it('quiet look: after pane-opened for an agent, the view hides its transcript and shows its progress lines', async () => {
    const { screen, channel, progress } = quietPlace();
    progress(analystLine('started: session s-1'));
    channel.showPaneOpened('analyst');

    channel.transcript({ kind: 'text', agentKey: 'analyst', text: 'words of the pane only' });
    progress(analystLine('text: words of the pane only'));
    progress(analystLine('ended: cost $0.10'));

    await shows(screen, '09:00 analyst ended · $0.10');
    expect(screen.text()).not.toContain('words of the pane only');
    channel.close();
  });

  it('quiet look: a pane-opened after a transcript event drops the live block of the agent, and its end commits nothing', async () => {
    const { screen, channel, progress } = quietPlace();
    progress(analystLine('started: session s-1'));
    channel.transcript({ kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Bash', shortForm: 'npm test' });
    await shows(screen, '● Bash(npm test)');
    const from = screen.mark();

    channel.showPaneOpened('analyst');
    progress(analystLine('ended: cost $0.10'));

    await shows(screen, '09:00 analyst ended · $0.10', from);
    channel.close();
    expect(screen.text(from)).not.toContain('Bash(npm test)');
  });

  it('quiet look: with no pane-opened, the view shows the transcript as today', async () => {
    const { screen, channel, progress } = quietPlace();
    progress(analystLine('started: session s-1'));

    channel.transcript({ kind: 'text', agentKey: 'analyst', text: 'words of the run pane' });

    await shows(screen, '── analyst · work');
    await shows(screen, 'words of the run pane');
    channel.close();
  });

  it('quiet look: with noColor, the signs stay and no colour code shows', async () => {
    const { screen, channel, progress } = quietPlace(120, true);
    progress(analystLine('started: session s-1'));
    progress(sliceLine('S1', 'started: session s-2'));
    progress(sliceLine('S1', 'ended: cost $0.10'));
    channel.showDone('S1');
    channel.showSideTurn(true);
    channel.transcript({ kind: 'text', agentKey: 'analyst', text: 'Run `npm test` first.' });
    channel.transcript({ kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Bash', shortForm: 'npm test' });
    channel.transcript({ kind: 'tool-result', agentKey: 'analyst', id: 't1', ok: false, shortForm: 'exit 1' });

    unanswered(channel.allowOrDeny({ tool: 'Bash', inputText: 'ls', inputHash: 'h1', title: '' }, 10, new AbortController().signal, 'analyst'));

    await shows(screen, '? analyst waiting for you · ● analyst work');
    await shows(screen, '◆ desk answering');
    await shows(screen, '✓ developer 1 done');
    await shows(screen, 'Run npm test first.');
    await shows(screen, '⎿ error: exit 1');
    expect(COLOUR_CODES.filter((code) => screen.written.includes(code))).toEqual([]);
    channel.close();
  });

  it('quiet look: at 60 columns, a progress line of 150 characters shows whole in rows with no ..., and its second row starts under the text', async () => {
    const { screen, channel, progress } = quietPlace(60);
    const words = Array.from({ length: 16 }, (_, index) => `word${String(index).padStart(2, '0')}`);
    const line = analystLine(`log: ${words.join(' ')}`);
    expect(line).toHaveLength(150);

    progress(line);

    await shows(screen, words.at(-1) ?? '');
    const rows = shownRows(screen);
    const first = rows.findIndex((row) => row.startsWith('09:00 analyst log:'));
    const quiet = rows.slice(first, first + 3);
    expect(quiet.map((row) => row.trimEnd().endsWith(ELLIPSIS))).toEqual([false, false, false]);
    expect(quiet[1]?.search(/\S/)).toBe('09:00 analyst '.length);
    for (const word of words) expect(quiet.join(' ')).toContain(word);
    channel.close();
  });

  it('quiet look: a live line of 300 characters wraps, and the live region of the agent still holds 8 rows', () => {
    const transcript = new LiveTranscript({ redactor: new SecretRedactor(), commit: () => {}, label: (who) => `${who} · work` });
    const long = Array.from({ length: 50 }, (_, index) => `w${String(index).padStart(4, '0')}`).join(' ');
    const lead = Array.from({ length: 6 }, (_, index) => `line ${index}`).join('\n\n');
    transcript.take({ kind: 'text-delta', agentKey: 'analyst', delta: `${lead}\n\n${long} end\n` });
    transcript.take({ kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Bash', shortForm: Array.from({ length: 16 }, (_, index) => `arg${index}`).join(' ') });

    const block = trimmed(transcript.render(60));

    expect(block).toHaveLength(STREAM_LINES + 1);
    expect(block.filter((row) => row.endsWith(ELLIPSIS) || visibleWidth(row) > 60)).toEqual([]);
    expect(block.join(' ')).toContain('arg15)');
  });

  it('quiet look: a permission input of 200 characters shows whole over several rows', async () => {
    const { screen, channel } = quietPlace(60);
    const words = Array.from({ length: 40 }, (_, index) => `part${index}`);
    const inputText = words.join(' ').padEnd(200, 'x');

    unanswered(channel.allowOrDeny({ tool: 'Bash', inputText, inputHash: 'h1', title: '' }, 10, new AbortController().signal, 'analyst'));

    await shows(screen, '(input h1)');
    for (const word of words) expect(screen.text()).toContain(word);
    expect(shownRows(screen).filter((row) => row.trimEnd().endsWith(ELLIPSIS))).toEqual([]);
    channel.close();
  });

  it('quiet look: below 5 columns, a barred reply and an option list with descriptions keep every row inside the width', () => {
    const reply = new BarredBlock(new Text('The analyst works on D2.', 0, 0), '│');
    const options = new OptionList(questionItems({ id: 'D1', text: 'Which?', options: [{ key: 'A', label: 'one', description: 'the cheaper one' }], recommended: 'A' }), () => {});

    const wider = [1, 2, 3, 4].flatMap((width) => [...reply.render(width), ...options.render(width)].filter((row) => visibleWidth(row) > width).map((row) => `${width}: ${row}`));

    expect(wider).toEqual([]);
  });

  it('quiet look: a line with a wide character wraps at the right column', () => {
    const line = new FixedLine(`${'x'.repeat(58)}漢字`);

    const rows = line.render(60);

    expect(rows.map((row) => visibleWidth(row))).toEqual([60, 2]);
  });
});
