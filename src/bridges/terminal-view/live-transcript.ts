import { type Component, type MarkdownTheme, Spacer, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import type { TranscriptEvent } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';
import { FixedLine } from './fixed-line.ts';
import { GuardedMarkdown } from './guarded-markdown.ts';
import { dim, red, type Style } from './view-styles.ts';

export const STREAM_LINES = 8;

const CALL_MARK = '●';
const RESULT_MARK = '  ⎿';
const SUBAGENT_MARK = '  ↳';
const SUBAGENT_LINES = 3;
const UNNAMED_CALL = '#';
const TRAILING_WORD = /\S+$/;

type ShownCall = { name: string; shortForm: string; subagentCalls: string[] };

type AgentLive = { text: string; calls: Map<string, ShownCall>; markdown: GuardedMarkdown };

type ToolCall = Extract<TranscriptEvent, { kind: 'tool-call' }>;

type ToolResult = Extract<TranscriptEvent, { kind: 'tool-result' }>;

type TranscriptCommit = (owner: string, entries: Component[]) => void;

export type TranscriptPlace = { redactor: Redactor; commit: TranscriptCommit; label: (owner: string) => string; failed?: Style; markdown?: MarkdownTheme };

function callText(call: Pick<ShownCall, 'name' | 'shortForm'>): string {
  return call.shortForm === '' ? call.name : `${call.name}(${call.shortForm})`;
}

function callLine(call: ShownCall): string {
  return `${CALL_MARK} ${callText(call)}`;
}

function subagentLine(text: string): string {
  return `${SUBAGENT_MARK} ${text}`;
}

function resultLine(result: Pick<ToolResult, 'ok' | 'shortForm'>): string {
  if (result.ok) return `${RESULT_MARK} ok`;
  return result.shortForm === '' ? `${RESULT_MARK} error` : `${RESULT_MARK} error: ${result.shortForm}`;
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
  readonly #agents = new Map<string, AgentLive>();
  #unnamed = 0;

  constructor(place: TranscriptPlace) {
    this.#place = place;
  }

  take(event: TranscriptEvent): void {
    if (event.kind === 'text-delta') this.#delta(event.agentKey, event.delta);
    if (event.kind === 'text') this.#text(event.agentKey, event.text, event.plain === true);
    if (event.kind === 'tool-call') this.#call(event);
    if (event.kind === 'tool-result') this.#result(event);
  }

  end(owner: string): void {
    const live = this.#agents.get(owner);
    if (!live) return;
    this.#flushCalls(owner, live);
    if (live.text.trim() !== '') this.#place.commit(owner, this.#textEntries(live.text, false));
    this.#agents.delete(owner);
  }

  drop(owner: string): void {
    this.#agents.delete(owner);
  }

  endAll(): void {
    for (const owner of [...this.#agents.keys()]) this.end(owner);
  }

  render(width: number): string[] {
    return [...this.#agents].flatMap(([owner, live]) => this.#block(owner, live, width));
  }

  invalidate(): void {
    for (const live of this.#agents.values()) live.markdown.invalidate();
  }

  #unnamedId(): string {
    this.#unnamed += 1;
    return `${UNNAMED_CALL}${this.#unnamed}`;
  }

  #live(owner: string): AgentLive {
    const known = this.#agents.get(owner);
    if (known) return known;
    const made: AgentLive = { text: '', calls: new Map(), markdown: this.#markdown('', false) };
    this.#agents.set(owner, made);
    return made;
  }

  #prune(owner: string): void {
    const live = this.#agents.get(owner);
    if (live && live.text === '' && live.calls.size === 0) this.#agents.delete(owner);
  }

  #delta(owner: string, delta: string): void {
    const live = this.#live(owner);
    this.#flushCalls(owner, live);
    live.text += delta;
  }

  #text(owner: string, text: string, plainOnly: boolean): void {
    const live = this.#agents.get(owner);
    if (live) {
      this.#flushCalls(owner, live);
      live.text = '';
    }
    this.#place.commit(owner, this.#textEntries(text, plainOnly));
    this.#prune(owner);
  }

  #call(call: ToolCall): void {
    if (call.parent === undefined) {
      this.#live(call.agentKey).calls.set(call.id || this.#unnamedId(), { name: call.name, shortForm: call.shortForm, subagentCalls: [] });
      return;
    }
    const started = this.#agents.get(call.agentKey)?.calls.get(call.parent);
    if (started) {
      started.subagentCalls = [...started.subagentCalls, callText(call)].slice(-SUBAGENT_LINES);
      return;
    }
    this.#place.commit(call.agentKey, [new FixedLine(dim(this.#shown(subagentLine(callText(call)))))]);
  }

  #result(result: ToolResult): void {
    const live = this.#agents.get(result.agentKey);
    const call = live?.calls.get(result.id);
    live?.calls.delete(result.id);
    this.#place.commit(result.agentKey, [...(call ? [this.#callEntry(call)] : []), this.#resultEntry(result)]);
    this.#prune(result.agentKey);
  }

  #flushCalls(owner: string, live: AgentLive): void {
    if (live.calls.size === 0) return;
    const entries = [...live.calls.values()].map((call) => this.#callEntry(call));
    live.calls.clear();
    this.#place.commit(owner, entries);
  }

  #shown(text: string): string {
    return this.#place.redactor.redact(text);
  }

  #textEntries(text: string, plainOnly: boolean): Component[] {
    return [new Spacer(1), this.#markdown(text, plainOnly)];
  }

  #markdown(text: string, plainOnly: boolean): GuardedMarkdown {
    return new GuardedMarkdown(this.#place.redactor, text, plainOnly, this.#place.markdown);
  }

  #callEntry(call: ShownCall): Component {
    return new FixedLine(this.#shown(callLine(call)));
  }

  #resultEntry(result: ToolResult): Component {
    const line = this.#shown(resultLine(result));
    return new FixedLine(result.ok ? dim(line) : (this.#place.failed ?? red)(line));
  }

  #pendingLines(call: ShownCall, width: number): string[] {
    const lines = [callLine(call), ...call.subagentCalls.map(subagentLine)];
    return lines.flatMap((line) => wrapTextWithAnsi(dim(this.#shown(line)), width));
  }

  #block(owner: string, live: AgentLive, width: number): string[] {
    const settled = settledText(live.text, this.#place.redactor);
    live.markdown.setText(settled);
    const text = settled.trim() === '' ? [] : live.markdown.render(width);
    const calls = [...live.calls.values()].flatMap((call) => this.#pendingLines(call, width));
    const body = [...text, ...calls].slice(-STREAM_LINES);
    if (body.length === 0) return [];
    return [...wrapTextWithAnsi(dim(this.#shown(this.#place.label(owner))), width), ...body];
  }
}
