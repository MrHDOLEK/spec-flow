import { type Component, Spacer, truncateToWidth } from '@earendil-works/pi-tui';
import type { TranscriptEvent } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { FixedLine } from './fixed-line.ts';
import { GuardedMarkdown } from './guarded-markdown.ts';
import { dim, red } from './view-styles.ts';

export const STREAM_LINES = 8;

const CALL_MARK = '●';
const RESULT_MARK = '  ⎿';
const SUBAGENT_MARK = '  ↳';
const SUBAGENT_LINES = 3;
const UNNAMED_CALL = '#';
const TRAILING_WORD = /\S+$/;

type ShownCall = { name: string; summary: string; subagentCalls: string[] };

type AskerLive = { text: string; calls: Map<string, ShownCall>; markdown: GuardedMarkdown };

type ToolCall = Extract<TranscriptEvent, { kind: 'tool-call' }>;

type ToolResult = Extract<TranscriptEvent, { kind: 'tool-result' }>;

type TranscriptCommit = (owner: string, entries: Component[]) => void;

export type TranscriptPlace = { redactor: Redactor; commit: TranscriptCommit; label: (owner: string) => string };

function callText(call: Pick<ShownCall, 'name' | 'summary'>): string {
  return call.summary === '' ? call.name : `${call.name}(${call.summary})`;
}

function callLine(call: ShownCall): string {
  return `${CALL_MARK} ${callText(call)}`;
}

function subagentLine(text: string): string {
  return `${SUBAGENT_MARK} ${text}`;
}

function resultLine(result: Pick<ToolResult, 'ok' | 'summary'>): string {
  if (result.ok) return `${RESULT_MARK} ok`;
  return result.summary === '' ? `${RESULT_MARK} error` : `${RESULT_MARK} error: ${result.summary}`;
}

function settledText(text: string, redactor: Redactor): string {
  const wordStart = text.search(TRAILING_WORD);
  let settled = wordStart < 0 ? text : text.slice(0, wordStart);
  let openStart = redactor.openSecretStart(settled);
  while (openStart < settled.length) {
    settled = settled.slice(0, openStart);
    openStart = redactor.openSecretStart(settled);
  }
  return settled;
}

export class LiveTranscript implements Component {
  readonly #place: TranscriptPlace;
  readonly #askers = new Map<string, AskerLive>();
  #unnamed = 0;

  constructor(place: TranscriptPlace) {
    this.#place = place;
  }

  take(event: TranscriptEvent): void {
    if (event.kind === 'text-delta') this.#delta(event.owner, event.delta);
    if (event.kind === 'text') this.#text(event.owner, event.text, event.plain === true);
    if (event.kind === 'tool-call') this.#call(event);
    if (event.kind === 'tool-result') this.#result(event);
  }

  end(owner: string): void {
    const live = this.#askers.get(owner);
    if (!live) return;
    this.#flushCalls(owner, live);
    if (live.text.trim() !== '') this.#place.commit(owner, this.#textEntries(live.text, false));
    this.#askers.delete(owner);
  }

  endAll(): void {
    for (const owner of [...this.#askers.keys()]) this.end(owner);
  }

  render(width: number): string[] {
    return [...this.#askers].flatMap(([owner, live]) => this.#block(owner, live, width));
  }

  invalidate(): void {
    for (const live of this.#askers.values()) live.markdown.invalidate();
  }

  #unnamedId(): string {
    this.#unnamed += 1;
    return `${UNNAMED_CALL}${this.#unnamed}`;
  }

  #live(owner: string): AskerLive {
    const known = this.#askers.get(owner);
    if (known) return known;
    const made: AskerLive = { text: '', calls: new Map(), markdown: new GuardedMarkdown(this.#place.redactor) };
    this.#askers.set(owner, made);
    return made;
  }

  #prune(owner: string): void {
    const live = this.#askers.get(owner);
    if (live && live.text === '' && live.calls.size === 0) this.#askers.delete(owner);
  }

  #delta(owner: string, delta: string): void {
    const live = this.#live(owner);
    this.#flushCalls(owner, live);
    live.text += delta;
  }

  #text(owner: string, text: string, plainOnly: boolean): void {
    const live = this.#askers.get(owner);
    if (live) {
      this.#flushCalls(owner, live);
      live.text = '';
    }
    this.#place.commit(owner, this.#textEntries(text, plainOnly));
    this.#prune(owner);
  }

  #call(call: ToolCall): void {
    if (call.parent === undefined) {
      this.#live(call.owner).calls.set(call.id || this.#unnamedId(), { name: call.name, summary: call.summary, subagentCalls: [] });
      return;
    }
    const started = this.#askers.get(call.owner)?.calls.get(call.parent);
    if (started) {
      started.subagentCalls = [...started.subagentCalls, callText(call)].slice(-SUBAGENT_LINES);
      return;
    }
    this.#place.commit(call.owner, [new FixedLine(dim(this.#shown(subagentLine(callText(call)))))]);
  }

  #result(result: ToolResult): void {
    const live = this.#askers.get(result.owner);
    const call = live?.calls.get(result.id);
    live?.calls.delete(result.id);
    this.#place.commit(result.owner, [...(call ? [this.#callEntry(call)] : []), this.#resultEntry(result)]);
    this.#prune(result.owner);
  }

  #flushCalls(owner: string, live: AskerLive): void {
    if (live.calls.size === 0) return;
    const entries = [...live.calls.values()].map((call) => this.#callEntry(call));
    live.calls.clear();
    this.#place.commit(owner, entries);
  }

  #shown(text: string): string {
    return this.#place.redactor.redact(text);
  }

  #textEntries(text: string, plainOnly: boolean): Component[] {
    return [new Spacer(1), new GuardedMarkdown(this.#place.redactor, text, plainOnly)];
  }

  #callEntry(call: ShownCall): Component {
    return new FixedLine(this.#shown(callLine(call)));
  }

  #resultEntry(result: ToolResult): Component {
    const line = this.#shown(resultLine(result));
    return new FixedLine(result.ok ? dim(line) : red(line));
  }

  #pendingLines(call: ShownCall, width: number): string[] {
    const lines = [callLine(call), ...call.subagentCalls.map(subagentLine)];
    return lines.map((line) => truncateToWidth(dim(this.#shown(line)), width));
  }

  #block(owner: string, live: AskerLive, width: number): string[] {
    const settled = settledText(live.text, this.#place.redactor);
    live.markdown.setText(settled);
    const text = settled.trim() === '' ? [] : live.markdown.render(width);
    const calls = [...live.calls.values()].flatMap((call) => this.#pendingLines(call, width));
    const body = [...text, ...calls].slice(-STREAM_LINES);
    if (body.length === 0) return [];
    return [truncateToWidth(dim(this.#shown(this.#place.label(owner))), width), ...body];
  }
}
