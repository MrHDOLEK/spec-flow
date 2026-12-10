import { type Component, ProcessTerminal, Spacer, type Terminal, Text, TuiMainScreen } from '@earendil-works/pi-tui';
import type { ExecutionView, ExecutionViewFactory, ViewPrompts } from '#engine/io';
import { type ModeName, type ProgramState, rowWho, type TranscriptEvent, type ViewEvent, type ViewRow } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';
import { FixedLine } from './fixed-line.ts';
import { LiveTranscript } from './live-transcript.ts';
import { RequestDialog } from './request-dialog.ts';
import { Scrollback } from './scrollback.ts';
import { StatusLine, statusText } from './status-line.ts';
import { terminalKeys } from './terminal-keys.ts';
import { bold } from './view-styles.ts';

export type LineOriginReader = (line: string) => { readonly agentKey: string; readonly what: string } | undefined;

export type MenuCommand = { readonly name: string; readonly usage: string; readonly description: string };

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
  opened?: () => void;
  closed?: () => void;
  noColor?: boolean;
};

const TICK_MS = 1000;
const HEADER_MARK = '── ';
const MIN_LIVE_LINES = 3;
const SHOWN_IN_TRANSCRIPT = ['text: ', 'tool: ', 'result: ', 'context: '];
const TRANSCRIPT_KINDS: ReadonlySet<ViewEvent['kind']> = new Set(['text-delta', 'text', 'tool-call', 'tool-result']);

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
  readonly #startedAt: number;
  readonly #tick: NodeJS.Timeout;
  #subjectId: string | undefined;
  #mode: ModeName | undefined;
  #lastLabel: string | undefined;
  #closed = false;

  constructor(prompts: ViewPrompts, options: TerminalViewOptions) {
    this.#options = options;
    this.#prompts = prompts;
    this.#redactor = options.redactor;
    this.#startedAt = this.#now();
    this.#tui = new TuiMainScreen(options.terminal ?? new ProcessTerminal());
    this.#transcript = new LiveTranscript({
      redactor: options.redactor,
      commit: (owner, entries) => this.#commit(owner, entries),
      label: (owner) => this.#label(owner),
    });
    this.#dialog = new RequestDialog({
      tui: this.#tui,
      prompts,
      redactor: options.redactor,
      promptLine: options.promptLine,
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
        escapeDialog: () => this.#dialog.escape(),
        dialogIdle: () => this.#dialog.idle(),
        working: () => [...this.#rows.keys()],
        interrupt: (working) => {
          this.#dialog.interrupt(working);
          this.#tui.requestRender();
        },
      }),
    );
    this.#tui.start();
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
    else if (isTranscript(event)) {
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
    this.#tui.stop();
  }

  #now(): number {
    return (this.#options.now?.() ?? new Date()).getTime();
  }

  #statusText(): string {
    const now = this.#now();
    const place = { subjectId: this.#subjectId, rows: [...this.#rows.values()], elapsedMs: now - this.#startedAt, now };
    return this.#redactor.redact(statusText(this.#mode ? { ...place, mode: this.#mode } : place));
  }

  #label(owner: string): string {
    const row = this.#rows.get(owner);
    return row ? `${rowWho(row)} ${row.step}` : owner;
  }

  #row(row: ViewRow): void {
    this.#rows.set(row.agentKey, row);
    if (row.subject) this.#subjectId = row.subject;
  }

  #rowEnded(owner: string): void {
    this.#transcript.end(owner);
    this.#rows.delete(owner);
  }

  #line(line: string): void {
    const origin = this.#options.lineOrigin(line);
    if (origin && this.#transcribed.has(origin.agentKey) && SHOWN_IN_TRANSCRIPT.some((kind) => origin.what.startsWith(kind))) return;
    this.#add([new FixedLine(this.#redactor.redact(line))]);
  }

  #commit(owner: string, entries: Component[]): void {
    const label = this.#label(owner);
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
