import { randomUUID } from 'node:crypto';
import {
  type AnswerResult,
  checkWords,
  type ChosenAnswer,
  contextOf,
  type HumanChannel,
  type HumanControls,
  LINE_TAKEN,
  type ModeName,
  type OpenPrompt,
  type PermissionAnswer,
  type ProgressEvent,
  type PromptAnswer,
  type RemoteHumanChannel,
  type AgentMeter,
  type ShownPermission,
  type ShownQuestion,
  STARTED,
  type TranscriptEvent,
  type ViewEvent,
  type ViewRow,
} from '#engine/api';

const OTHER = 'other';

const NO_LINE_READER = 'the run reads no owner lines now';
const NO_CONTROLS = 'the run takes no interrupt or mode switch now';
const DONE_REPLAY_MS = 60_000;

type Accepted<T> = { kind: 'accepted'; value: T } | { kind: 'refused'; message: string };

type Waiting = { prompt: OpenPrompt; settle(answer: PromptAnswer): AnswerResult };

export type RemoteOwnerOptions = { specId: string; questionMinutes: number; now?: () => number };

function chosenAnswer(question: ShownQuestion, answer: PromptAnswer): Accepted<ChosenAnswer> {
  if (answer.kind !== 'question') return { kind: 'refused', message: `${question.id} is a question: answer it with a key` };
  const chosen = answer.answers.find((entry) => entry.id === question.id);
  if (!chosen) return { kind: 'refused', message: `the answer names no ${question.id}` };
  const option = question.options.find((entry) => entry.key === chosen.key);
  if (!option && chosen.key !== OTHER) return { kind: 'refused', message: `${chosen.key} is not a key of ${question.id}` };
  const words = checkWords(chosen.words.trim() === '' && option ? option.label : chosen.words);
  if (words.kind === 'refused') return { kind: 'refused', message: words.message };
  return { kind: 'accepted', value: { id: question.id, key: chosen.key, words: words.line } };
}

function wordsAnswer(answer: PromptAnswer): Accepted<string> {
  if (answer.kind !== 'words') return { kind: 'refused', message: 'this prompt takes words for the actor' };
  return { kind: 'accepted', value: answer.words };
}

function permissionAnswer(answer: PromptAnswer): Accepted<PermissionAnswer> {
  if (answer.kind !== 'permission') return { kind: 'refused', message: 'a permission prompt takes allow or deny' };
  return { kind: 'accepted', value: answer.answer };
}

export class RemoteOwnerTerminal implements HumanChannel, RemoteHumanChannel {
  readonly present = true;
  readonly subject: string;
  readonly questionMinutes: number;
  readonly #channelId = randomUUID().slice(0, 8);
  readonly #open = new Map<string, Waiting>();
  readonly #answered = new Set<string>();
  readonly #followers = new Set<(event: ViewEvent) => void>();
  readonly #rows = new Map<string, ViewRow>();
  readonly #done = new Map<string, number>();
  readonly #panes = new Set<string>();
  readonly #now: () => number;
  #sideTurn: boolean | undefined;
  #idle: ((line: string) => void) | undefined;
  #controls: HumanControls | undefined;
  #mode: ModeName | undefined;
  #title: string | undefined;
  #closed = false;
  #count = 0;

  constructor(options: RemoteOwnerOptions) {
    this.subject = options.specId;
    this.questionMinutes = options.questionMinutes;
    this.#now = options.now ?? (() => Date.now());
  }

  #emit(event: ViewEvent): void {
    for (const follower of this.#followers) follower(event);
  }

  #nextId(): string {
    this.#count += 1;
    return `${this.subject}-${this.#channelId}-${this.#count}`;
  }

  #wait<T>(prompt: OpenPrompt, signal: AbortSignal, accept: (answer: PromptAnswer) => Accepted<T>): Promise<T> {
    if (this.#closed) return Promise.reject(new Error('the owner channel is closed'));
    if (signal.aborted) return Promise.reject(new Error('aborted'));
    return new Promise((resolve, reject) => {
      const done = () => {
        this.#open.delete(prompt.id);
        signal.removeEventListener('abort', onAbort);
        this.#emit({ kind: 'prompt-closed', id: prompt.id });
      };
      const onAbort = () => {
        done();
        reject(new Error('aborted'));
      };
      const settle = (answer: PromptAnswer): AnswerResult => {
        const accepted = accept(answer);
        if (accepted.kind === 'refused') return { kind: 'refused', message: accepted.message };
        this.#answered.add(prompt.id);
        done();
        resolve(accepted.value);
        return { kind: 'taken' };
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#open.set(prompt.id, { prompt, settle });
      this.#emit({ kind: 'prompt', prompt });
    });
  }

  choose(question: ShownQuestion, signal: AbortSignal, owner = ''): Promise<ChosenAnswer> {
    const prompt: OpenPrompt = { id: this.#nextId(), subject: this.subject, agentKey: owner, kind: 'question', questions: [question] };
    return this.#wait(prompt, signal, (answer) => chosenAnswer(question, answer));
  }

  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, owner = ''): Promise<PermissionAnswer> {
    const prompt: OpenPrompt = { id: this.#nextId(), subject: this.subject, agentKey: owner, kind: 'permission', permission, minutes };
    return this.#wait(prompt, signal, permissionAnswer);
  }

  words(owner: string, signal: AbortSignal): Promise<string> {
    const prompt: OpenPrompt = { id: this.#nextId(), subject: this.subject, agentKey: owner, kind: 'words' };
    return this.#wait(prompt, signal, wordsAnswer);
  }

  control(controls: HumanControls): void {
    this.#controls = controls;
  }

  showMode(mode: ModeName): void {
    this.#mode = mode;
    this.#emit({ kind: 'mode', mode });
  }

  showDone(agentKey: string): void {
    this.#done.set(agentKey, this.#now());
    this.#panes.delete(agentKey);
    this.#emit({ kind: 'done', agentKey });
  }

  showPaneOpened(agentKey: string): void {
    this.#panes.add(agentKey);
    this.#emit({ kind: 'pane-opened', agentKey });
  }

  showSideTurn(busy: boolean): void {
    this.#sideTurn = busy;
    this.#emit({ kind: 'side-turn', busy });
  }

  #recentDone(): string[] {
    const now = this.#now();
    return [...this.#done].flatMap(([agentKey, at]) => (now - at < DONE_REPLAY_MS ? [agentKey] : []));
  }

  showTitle(text: string): void {
    this.#title = text;
    this.#emit({ kind: 'title', text });
  }

  interrupt(owner: string): string {
    return this.#closed || !this.#controls ? NO_CONTROLS : this.#controls.interrupt(owner);
  }

  switchMode(): string {
    return this.#closed || !this.#controls ? NO_CONTROLS : this.#controls.switchMode();
  }

  openPrompts(): OpenPrompt[] {
    return [...this.#open.values()].map((waiting) => waiting.prompt);
  }

  answer(promptId: string, answer: PromptAnswer): AnswerResult {
    const waiting = this.#open.get(promptId);
    if (waiting) return waiting.settle(answer);
    return this.#answered.has(promptId) ? { kind: 'answered-before' } : { kind: 'unknown-prompt' };
  }

  tell(words: string): string {
    if (this.#closed || !this.#idle) return NO_LINE_READER;
    this.#idle(words);
    return LINE_TAKEN;
  }

  follow(listener: (event: ViewEvent) => void): () => void {
    for (const row of this.#rows.values()) listener({ kind: 'row', row });
    if (this.#mode) listener({ kind: 'mode', mode: this.#mode });
    for (const agentKey of this.#panes) listener({ kind: 'pane-opened', agentKey });
    for (const agentKey of this.#recentDone()) listener({ kind: 'done', agentKey });
    if (this.#sideTurn !== undefined) listener({ kind: 'side-turn', busy: this.#sideTurn });
    if (this.#title !== undefined) listener({ kind: 'title', text: this.#title });
    for (const prompt of this.openPrompts()) listener({ kind: 'prompt', prompt });
    this.#followers.add(listener);
    return () => {
      this.#followers.delete(listener);
    };
  }

  listen(idle: (line: string) => void): void {
    this.#idle = idle;
  }

  print(line: string): void {
    this.#emit({ kind: 'line', line });
  }

  transcript(event: TranscriptEvent): void {
    this.#emit(event);
  }

  progress(event: ProgressEvent): void {
    const owner = event.lane ?? event.stage;
    const row: ViewRow = { ...this.#rows.get(owner), agentKey: owner, subject: event.subject, stage: event.stage, step: event.step, lastEventAt: event.at, ...contextOf(event.what) };
    if (event.lane !== undefined) row.lane = event.lane;
    if (event.what.startsWith(STARTED)) this.#done.delete(owner);
    this.#rows.set(owner, row);
    this.#emit({ kind: 'row', row });
  }

  meters(): AgentMeter[] {
    return [...this.#rows.values()].flatMap((row) =>
      row.usedTokens !== undefined && row.limitTokens !== undefined ? [{ agentKey: row.agentKey, usedTokens: row.usedTokens, limitTokens: row.limitTokens }] : [],
    );
  }

  lastEventAt(): Date | undefined {
    const times = [...this.#rows.values()].flatMap((row) => (row.lastEventAt ? [row.lastEventAt.getTime()] : []));
    return times.length > 0 ? new Date(Math.max(...times)) : undefined;
  }

  close(): void {
    this.#closed = true;
    this.#idle = undefined;
    this.#controls = undefined;
  }
}
