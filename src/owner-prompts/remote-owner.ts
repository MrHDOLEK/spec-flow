import { randomUUID } from 'node:crypto';
import type { ProgressEvent } from '../flow-contracts/progress-events.ts';
import type { AnswerResult, RemoteOwnerChannel, RunMeter } from '../flow-contracts/remote-owner.ts';
import type { PermissionMode } from '../flow-contracts/permission-modes.ts';
import { contextOf } from '../run-progress/progress-line.ts';
import type { OpenPrompt, PromptAnswer, TranscriptEvent, ViewEvent, ViewRow } from '../flow-contracts/run-view.ts';
import { checkWords } from './owner-words.ts';
import type { ChosenAnswer, OwnerControls, OwnerTerminal, PermissionAnswer, ShownPermission, ShownQuestion } from './prompt-queue.ts';

const OTHER = 'other';

export const NO_LINE_READER = 'the run reads no owner lines now';
export const LINE_TAKEN = 'taken';
const NO_CONTROLS = 'the run takes no interrupt or mode switch now';

type Accepted<T> = { kind: 'accepted'; value: T } | { kind: 'refused'; message: string };

type Waiting = { prompt: OpenPrompt; settle(answer: PromptAnswer): AnswerResult };

export type RemoteOwnerOptions = { specId: string; questionMinutes: number };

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

export class RemoteOwnerTerminal implements OwnerTerminal, RemoteOwnerChannel {
  readonly present = true;
  readonly specId: string;
  readonly questionMinutes: number;
  readonly #channelId = randomUUID().slice(0, 8);
  readonly #open = new Map<string, Waiting>();
  readonly #answered = new Set<string>();
  readonly #followers = new Set<(event: ViewEvent) => void>();
  readonly #rows = new Map<string, ViewRow>();
  #idle: ((line: string) => void) | undefined;
  #controls: OwnerControls | undefined;
  #mode: PermissionMode | undefined;
  #closed = false;
  #count = 0;

  constructor(options: RemoteOwnerOptions) {
    this.specId = options.specId;
    this.questionMinutes = options.questionMinutes;
  }

  #emit(event: ViewEvent): void {
    for (const follower of this.#followers) follower(event);
  }

  #nextId(): string {
    this.#count += 1;
    return `${this.specId}-${this.#channelId}-${this.#count}`;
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
    const prompt: OpenPrompt = { id: this.#nextId(), specId: this.specId, owner, kind: 'question', questions: [question] };
    return this.#wait(prompt, signal, (answer) => chosenAnswer(question, answer));
  }

  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, owner = ''): Promise<PermissionAnswer> {
    const prompt: OpenPrompt = { id: this.#nextId(), specId: this.specId, owner, kind: 'permission', permission, minutes };
    return this.#wait(prompt, signal, permissionAnswer);
  }

  words(owner: string, signal: AbortSignal): Promise<string> {
    const prompt: OpenPrompt = { id: this.#nextId(), specId: this.specId, owner, kind: 'words' };
    return this.#wait(prompt, signal, wordsAnswer);
  }

  control(controls: OwnerControls): void {
    this.#controls = controls;
  }

  showMode(mode: PermissionMode): void {
    this.#mode = mode;
    this.#emit({ kind: 'mode', mode });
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
    const owner = event.slice ?? event.actor;
    const row: ViewRow = { ...this.#rows.get(owner), owner, specId: event.specId, actor: event.actor, step: event.step, lastEventAt: event.at, ...contextOf(event.what) };
    if (event.slice !== undefined) row.slice = event.slice;
    this.#rows.set(owner, row);
    this.#emit({ kind: 'row', row });
  }

  meters(): RunMeter[] {
    return [...this.#rows.values()].flatMap((row) =>
      row.usedTokens !== undefined && row.limitTokens !== undefined ? [{ owner: row.owner, usedTokens: row.usedTokens, limitTokens: row.limitTokens }] : [],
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
