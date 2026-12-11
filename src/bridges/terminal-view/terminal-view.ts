import { type Component, ProcessTerminal, Spacer, type Terminal, Text, TuiMainScreen } from '@earendil-works/pi-tui';
import type { ExecutionView, ExecutionViewFactory, ViewPrompts } from '#engine/io';
import { ENDED, type ModeName, type ProgramState, rowWho, STARTED, type TranscriptEvent, type ViewEvent, type ViewRow } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';
import { BarredBlock } from './barred-block.ts';
import type { MenuCommand } from './command-menu.ts';
import { FixedLine } from './fixed-line.ts';
import { LiveTranscript } from './live-transcript.ts';
import { RequestDialog } from './request-dialog.ts';
import { Scrollback } from './scrollback.ts';
import { StatusLine, statusText } from './status-line.ts';
import { terminalKeys } from './terminal-keys.ts';
import { bold, markdownTheme, redactedPaint, type ViewPaint, viewPaint } from './view-styles.ts';

type LineOrigin = { readonly agentKey: string; readonly what: string; readonly at?: Date; readonly stage?: string; readonly step?: string; readonly lane?: string };

export type LineOriginReader = (line: string) => LineOrigin | undefined;

export type TerminalViewOptions = {
  terminal?: Terminal;
  promptLine: boolean;
  now?: () => Date;
  interrupt?: () => void;
  redactor: Redactor;
  lineOrigin: LineOriginReader;
  app?: string;
  commands?: readonly MenuCommand[];
  replyKey?: string;
  whoText?: (row: ViewRow) => string;
  shownKinds?: Readonly<Record<string, string>>;
  opened?: () => void;
  closed?: () => void;
  noColor?: boolean;
};

const TICK_MS = 1000;
const HEADER_MARK = '── ';
const MIN_LIVE_LINES = 3;
const SHOWN_IN_TRANSCRIPT = ['text: ', 'tool: ', 'result: ', 'context: '];
const TRANSCRIPT_KINDS: ReadonlySet<ViewEvent['kind']> = new Set(['text-delta', 'text', 'tool-call', 'tool-result']);
const LABEL_JOIN = ' · ';
const REPLY_MARK = '◆ ';
const REPLY_BAR = '│';
const STARTED_SHOWN = 'started';
const ENDED_SHOWN = 'ended · ';
const DONE_SHOWN_MS = 60_000;
const CLOCK_DIGITS = 2;

function clockText(at: Date): string {
  return [at.getHours(), at.getMinutes()].map((part) => String(part).padStart(CLOCK_DIGITS, '0')).join(':');
}

function quietWhat(what: string, shownKinds: Readonly<Record<string, string>>): string {
  if (what.startsWith(STARTED)) return STARTED_SHOWN;
  if (what.startsWith(ENDED)) return `${ENDED_SHOWN}${what.slice(ENDED.length)}`;
  const kind = Object.keys(shownKinds).find((prefix) => what.startsWith(prefix));
  return kind === undefined ? what : `${shownKinds[kind]}${what.slice(kind.length)}`;
}

function originRow(origin: LineOrigin): ViewRow {
  const row: ViewRow = { agentKey: origin.agentKey, stage: origin.stage ?? origin.agentKey, step: origin.step ?? '' };
  if (origin.lane !== undefined) row.lane = origin.lane;
  return row;
}

function isTranscript(event: ViewEvent): event is TranscriptEvent {
  return TRANSCRIPT_KINDS.has(event.kind);
}

class LiveRegion implements Component {
  readonly #parts: readonly Component[];
  readonly #height: () => number;

  constructor(parts: readonly Component[], height: () => number) {
    this.#parts = parts;
    this.#height = height;
  }

  render(width: number): string[] {
    const lines = this.#parts.flatMap((part) => part.render(width));
    const most = Math.max(MIN_LIVE_LINES, this.#height());
    return lines.length > most ? lines.slice(lines.length - most) : lines;
  }

  invalidate(): void {
    for (const part of this.#parts) part.invalidate();
  }
}

class TerminalView implements ExecutionView {
  readonly #options: TerminalViewOptions;
  readonly #prompts: ViewPrompts;
  readonly #redactor: Redactor;
  readonly #tui: TuiMainScreen;
  readonly #rows = new Map<string, ViewRow>();
  readonly #scrollback = new Scrollback();
  readonly #transcript: LiveTranscript;
  readonly #dialog: RequestDialog;
  readonly #live: LiveRegion;
  readonly #transcribed = new Set<string>();
  readonly #known = new Map<string, ViewRow>();
  readonly #doneAt = new Map<string, number>();
  readonly #panes = new Set<string>();
  readonly #paint: ViewPaint;
  readonly #startedAt: number;
  readonly #tick: NodeJS.Timeout;
  #subjectId: string | undefined;
  #mode: ModeName | undefined;
  #lastLabel: string | undefined;
  #replying = false;
  #titled = false;
  #closed = false;

  constructor(prompts: ViewPrompts, options: TerminalViewOptions) {
    this.#options = options;
    this.#prompts = prompts;
    this.#redactor = options.redactor;
    this.#paint = redactedPaint(viewPaint(options.noColor === true), options.redactor);
    this.#startedAt = this.#now();
    this.#tui = new TuiMainScreen(options.terminal ?? new ProcessTerminal());
    this.#transcript = new LiveTranscript({
      redactor: options.redactor,
      commit: (owner, entries) => this.#commit(owner, entries),
      label: (owner) => this.#label(owner),
      failed: this.#paint.failed,
      markdown: markdownTheme(options.noColor === true),
    });
    this.#dialog = new RequestDialog({
      tui: this.#tui,
      prompts,
      redactor: options.redactor,
      promptLine: options.promptLine,
      ...(options.commands ? { commands: options.commands } : {}),
      paint: this.#paint,
      who: (agentKey) => this.#who(agentKey),
      record: (text) => this.#add([new Text(this.#redactor.redact(text), 0, 0)]),
      now: () => this.#now(),
    });
    const status = new StatusLine(() => this.#statusText());
    this.#live = new LiveRegion([this.#transcript, status, this.#dialog], () => this.#tui.terminal.rows - 1);
    this.#tui.addChild(this.#scrollback);
    this.#tui.addChild(this.#live);
    this.#tui.addInputListener(
      terminalKeys({
        hangUp: () => (this.#options.interrupt ?? (() => process.kill(process.pid, 'SIGINT')))(),
        switchMode: () => this.#prompts.switchMode?.(),
        menuOpen: () => this.#dialog.menuOpen(),
        escapeDialog: () => this.#dialog.escape(),
        dialogIdle: () => this.#dialog.idle(),
        working: () => this.#working(),
        interrupt: (working) => {
          this.#dialog.interrupt(working);
          this.#tui.requestRender();
        },
      }),
    );
    this.#tui.start();
    options.opened?.();
    this.#tick = setInterval(() => this.#tui.requestRender(), TICK_MS);
    this.#tick.unref();
  }

  show(event: ViewEvent): void {
    if (this.#closed) return;
    if (event.kind === 'line') this.#line(event.line);
    else if (event.kind === 'row') this.#row(event.row);
    else if (event.kind === 'row-ended') this.#rowEnded(event.agentKey);
    else if (event.kind === 'prompt') this.#dialog.opened(event.prompt);
    else if (event.kind === 'prompt-closed') this.#dialog.closed(event.id);
    else if (event.kind === 'mode') this.#mode = event.mode;
    else if (event.kind === 'done') this.#doneAt.set(event.agentKey, this.#now());
    else if (event.kind === 'pane-opened') this.#paneOpened(event.agentKey);
    else if (event.kind === 'side-turn') this.#replying = event.busy;
    else if (event.kind === 'title') this.#title(event.text);
    else if (isTranscript(event) && !this.#panes.has(event.agentKey)) {
      this.#transcribed.add(event.agentKey);
      this.#transcript.take(event);
    }
    this.#tui.requestRender();
  }

  showState(state: ProgramState): void {
    if (this.#closed) return;
    const { app } = this.#options;
    this.#tui.terminal.setProgramStatus({
      state: state.state,
      ...(state.kind ? { kind: state.kind } : {}),
      ...(app ? { app } : {}),
      message: this.#redactor.redact(state.text),
    });
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#tick);
    this.#transcript.endAll();
    this.#dialog.hide();
    this.#tui.removeChild(this.#live);
    this.#tui.renderNow();
    if (this.#titled) this.#tui.terminal.setTitle('');
    this.#tui.stop();
    this.#options.closed?.();
  }

  #title(text: string): void {
    this.#titled = true;
    this.#tui.terminal.setTitle(this.#redactor.redact(text));
  }

  #now(): number {
    return (this.#options.now?.() ?? new Date()).getTime();
  }

  #statusText(): string {
    const now = this.#now();
    const { replyKey } = this.#options;
    const place = {
      subjectId: this.#subjectId,
      rows: [...this.#rows.values()],
      elapsedMs: now - this.#startedAt,
      now,
      waiting: this.#dialog.askers().map((agentKey) => this.#who(agentKey)),
      done: [...this.#doneAt].filter(([, at]) => now - at < DONE_SHOWN_MS).map(([agentKey]) => this.#who(agentKey)),
      who: (row: ViewRow) => this.#whoText(row),
      ...(this.#mode ? { mode: this.#mode } : {}),
      ...(this.#replying && replyKey ? { replying: replyKey } : {}),
    };
    return statusText(place, this.#paint);
  }

  #whoText(row: ViewRow): string {
    return (this.#options.whoText ?? rowWho)(row);
  }

  #who(agentKey: string): string {
    const row = this.#rows.get(agentKey) ?? this.#known.get(agentKey);
    return row ? this.#whoText(row) : agentKey;
  }

  #working(): string[] {
    const { replyKey } = this.#options;
    return [...this.#rows.keys(), ...(this.#replying && replyKey ? [replyKey] : [])];
  }

  #label(agentKey: string): string {
    const row = this.#rows.get(agentKey);
    return row ? `${this.#whoText(row)}${LABEL_JOIN}${row.step}` : agentKey;
  }

  #row(row: ViewRow): void {
    this.#rows.set(row.agentKey, row);
    this.#known.set(row.agentKey, row);
    this.#doneAt.delete(row.agentKey);
    if (row.subject) this.#subjectId = row.subject;
  }

  #paneOpened(agentKey: string): void {
    this.#panes.add(agentKey);
    this.#transcript.drop(agentKey);
  }

  #rowEnded(agentKey: string): void {
    this.#transcript.end(agentKey);
    this.#rows.delete(agentKey);
    this.#panes.delete(agentKey);
  }

  #line(line: string): void {
    const origin = this.#options.lineOrigin(line);
    if (origin && this.#hidden(origin)) return;
    this.#add([origin?.at ? this.#quietLine(origin, origin.at) : new FixedLine(this.#redactor.redact(line))]);
  }

  #hidden(origin: LineOrigin): boolean {
    if (!SHOWN_IN_TRANSCRIPT.some((kind) => origin.what.startsWith(kind))) return false;
    return this.#transcribed.has(origin.agentKey) || this.#panes.has(origin.agentKey);
  }

  #quietLine(origin: LineOrigin, at: Date): FixedLine {
    const head = `${this.#paint.meta(clockText(at))} ${this.#paint.agent(this.#whoText(originRow(origin)))} `;
    return new FixedLine(this.#redactor.redact(quietWhat(origin.what, this.#options.shownKinds ?? {})), head);
  }

  #reply(entries: Component[]): void {
    this.#lastLabel = undefined;
    const bar = this.#paint.reply(REPLY_BAR);
    this.#add([new Spacer(1), new FixedLine(this.#paint.reply(`${REPLY_MARK}${this.#options.replyKey ?? ''}`)), ...entries.map((entry) => new BarredBlock(entry, bar))]);
  }

  #commit(agentKey: string, entries: Component[]): void {
    if (agentKey === this.#options.replyKey) {
      this.#reply(entries);
      return;
    }
    const label = this.#label(agentKey);
    if (label !== this.#lastLabel) {
      this.#lastLabel = label;
      this.#add([new Spacer(1), new FixedLine(bold(this.#redactor.redact(`${HEADER_MARK}${label}`)))]);
    }
    this.#add(entries);
  }

  #add(entries: Component[]): void {
    for (const entry of entries) this.#scrollback.addChild(entry);
    if (!this.#scrollback.full()) return;
    const trimmed = this.#scrollback.dropAbove(this.#tui.captureRenderState(), this.#tui.terminal.columns);
    if (trimmed) this.#tui.restoreRenderState(trimmed);
  }
}

export function terminalView(options: TerminalViewOptions): ExecutionViewFactory {
  return (prompts) => new TerminalView(prompts, options);
}
