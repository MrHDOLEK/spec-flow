import { type Component, matchesKey, ProcessTerminal, Spacer, type Terminal, Text, TuiMainScreen } from '@earendil-works/pi-tui';
import type { RunView, RunViewFactory, ViewPrompts } from '../core/process-engine/io/index.ts';
import type { ViewEvent, ViewRow, PermissionMode } from '../core/process-engine/values/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { readProgressLine } from '../run-progress/progress-line.ts';
import { FixedLine } from './fixed-line.ts';
import { LiveTranscript } from './live-transcript.ts';
import { OwnerDialog } from './owner-dialog.ts';
import { rowWho } from './progress-rows.ts';
import { Scrollback } from './scrollback.ts';
import { StatusLine, statusText } from './status-line.ts';
import { bold } from './view-styles.ts';

export type TerminalViewOptions = {
  terminal?: Terminal;
  promptLine: boolean;
  now?: () => Date;
  interrupt?: () => void;
  redactor: Redactor;
};

const TICK_MS = 1000;
const HEADER_MARK = '── ';
const MIN_LIVE_LINES = 3;
const SHOWN_IN_TRANSCRIPT = ['text: ', 'tool: ', 'result: ', 'context: '];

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

class TerminalView implements RunView {
  readonly #options: TerminalViewOptions;
  readonly #prompts: ViewPrompts;
  readonly #redactor: Redactor;
  readonly #tui: TuiMainScreen;
  readonly #rows = new Map<string, ViewRow>();
  readonly #scrollback = new Scrollback();
  readonly #transcript: LiveTranscript;
  readonly #dialog: OwnerDialog;
  readonly #live: LiveRegion;
  readonly #transcribed = new Set<string>();
  readonly #startedAt: number;
  readonly #tick: NodeJS.Timeout;
  #specId: string | undefined;
  #mode: PermissionMode | undefined;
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
    this.#dialog = new OwnerDialog({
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
    this.#tui.addInputListener((data) => this.#controlKey(data));
    this.#tui.start();
    this.#tick = setInterval(() => this.#tui.requestRender(), TICK_MS);
    this.#tick.unref();
  }

  show(event: ViewEvent): void {
    if (this.#closed) return;
    if (event.kind === 'line') this.#line(event.line);
    else if (event.kind === 'row') this.#row(event.row);
    else if (event.kind === 'row-ended') this.#rowEnded(event.owner);
    else if (event.kind === 'prompt') this.#dialog.opened(event.prompt);
    else if (event.kind === 'prompt-closed') this.#dialog.closed(event.id);
    else if (event.kind === 'mode') this.#mode = event.mode;
    else {
      this.#transcribed.add(event.owner);
      this.#transcript.take(event);
    }
    this.#tui.requestRender();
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

  #controlKey(data: string): { consume: true } | undefined {
    if (matchesKey(data, 'ctrl+c')) {
      (this.#options.interrupt ?? (() => process.kill(process.pid, 'SIGINT')))();
      return { consume: true };
    }
    if (matchesKey(data, 'shift+tab')) {
      this.#prompts.switchMode?.();
      return { consume: true };
    }
    if (!matchesKey(data, 'escape')) return undefined;
    if (this.#dialog.escape()) return { consume: true };
    if (!this.#dialog.idle() || this.#rows.size === 0) return undefined;
    this.#dialog.interrupt([...this.#rows.keys()]);
    this.#tui.requestRender();
    return { consume: true };
  }

  #now(): number {
    return (this.#options.now?.() ?? new Date()).getTime();
  }

  #statusText(): string {
    const now = this.#now();
    const place = { specId: this.#specId, rows: [...this.#rows.values()], elapsedMs: now - this.#startedAt, now };
    return this.#redactor.redact(statusText(this.#mode ? { ...place, mode: this.#mode } : place));
  }

  #label(owner: string): string {
    const row = this.#rows.get(owner);
    return row ? `${rowWho(row)} ${row.step}` : owner;
  }

  #row(row: ViewRow): void {
    this.#rows.set(row.owner, row);
    if (row.specId) this.#specId = row.specId;
  }

  #rowEnded(owner: string): void {
    this.#transcript.end(owner);
    this.#rows.delete(owner);
  }

  #line(line: string): void {
    const read = readProgressLine(line);
    const owner = read ? (read.slice ?? read.actor) : undefined;
    if (read && owner !== undefined && this.#transcribed.has(owner) && SHOWN_IN_TRANSCRIPT.some((kind) => read.what.startsWith(kind))) return;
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

export function terminalView(options: TerminalViewOptions): RunViewFactory {
  return (prompts) => new TerminalView(prompts, options);
}
