import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import type { OpenPrompt, PromptAnswer, RunView, RunViewFactory, TranscriptEvent, ViewEvent } from '../flow-contracts/run-view.ts';
import { answerLine, shownDescription, shownLabel, shownQuestionText } from '../flow-contracts/owner-questions.ts';
import type { PermissionMode } from '../flow-contracts/permission-modes.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { checkWords } from './owner-words.ts';
import type { ChosenAnswer, OwnerControls, OwnerTerminal, PermissionAnswer, ShownPermission, ShownQuestion } from './prompt-queue.ts';

const OTHER = 'other';
const LINE_BREAKS = /\s*[\r\n]+\s*/g;

function oneLine(text: string): string {
  return text.replace(LINE_BREAKS, ' ').trim();
}

function isListPick(question: ShownQuestion, words: string): boolean {
  const numbers = question.options.map((_, index) => String(index + 1));
  return [...numbers, ...question.options.map((option) => option.key)].includes(words);
}

type LineWaiter = { resolve(line: string): void; reject(error: Error): void };

export type IdleLine = (line: string) => void;

export class LineTerminal implements OwnerTerminal {
  readonly present: boolean;
  readonly #input: Readable;
  readonly #output: Writable;
  readonly #redactor: Redactor;
  readonly #buffered: string[] = [];
  #closed = false;
  #ended = false;
  #prompting = 0;
  #waiter: LineWaiter | undefined;
  #idle: IdleLine | undefined;
  #interface: ReturnType<typeof createInterface> | undefined;

  constructor(input: Readable, output: Writable, redactor: Redactor, present = true) {
    this.#input = input;
    this.#output = output;
    this.present = present;
    this.#redactor = redactor;
  }

  listen(idle: IdleLine): void {
    this.#idle = idle;
    this.#start();
    this.#flushIdle();
  }

  print(line: string): void {
    this.#write(`${line}\n`);
  }

  close(): void {
    this.#closed = true;
    this.#interface?.close();
  }

  #write(text: string): void {
    if (!this.#closed) this.#output.write(this.#redactor.redact(text));
  }

  #start(): void {
    if (this.#interface) return;
    this.#interface = createInterface({ input: this.#input, terminal: false });
    this.#interface.on('line', (line) => this.#take(line));
    this.#interface.on('close', () => {
      this.#ended = true;
      const waiter = this.#waiter;
      this.#waiter = undefined;
      waiter?.reject(new Error('the terminal closed'));
    });
  }

  #take(line: string): void {
    const waiter = this.#waiter;
    if (waiter) {
      this.#waiter = undefined;
      waiter.resolve(line);
      return;
    }
    if (this.#idle && this.#prompting === 0) {
      this.#idle(line);
      return;
    }
    this.#buffered.push(line);
  }

  #flushIdle(): void {
    const idle = this.#idle;
    if (!idle || this.#prompting > 0) return;
    for (const line of this.#buffered.splice(0)) idle(line);
  }

  #nextLine(signal: AbortSignal): Promise<string> {
    this.#start();
    const buffered = this.#buffered.shift();
    if (buffered !== undefined) return Promise.resolve(buffered);
    if (this.#ended) return Promise.reject(new Error('the terminal closed'));
    if (signal.aborted) return Promise.reject(new Error('aborted'));
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (this.#waiter === waiter) this.#waiter = undefined;
        reject(new Error('aborted'));
      };
      const waiter: LineWaiter = {
        resolve: (line) => {
          signal.removeEventListener('abort', onAbort);
          resolve(line);
        },
        reject: (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#waiter = waiter;
    });
  }

  async #ask(prompt: string, signal: AbortSignal): Promise<string> {
    if (this.#closed) throw new Error('the terminal is closed');
    this.#write(prompt);
    return (await this.#nextLine(signal)).trim();
  }

  hold(): void {
    this.#prompting += 1;
  }

  release(): void {
    if (this.#prompting === 0) return;
    this.#prompting -= 1;
    this.#flushIdle();
  }

  async #prompt<T>(show: () => Promise<T>): Promise<T> {
    this.hold();
    try {
      return await show();
    } finally {
      this.release();
    }
  }

  choose(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    return this.#prompt(() => this.#choose(question, signal));
  }

  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    return this.#prompt(() => this.#allowOrDeny(permission, minutes, signal));
  }

  words(owner: string, signal: AbortSignal): Promise<string> {
    return this.#prompt(async () => {
      this.#write(`\nYou interrupted ${owner}. Type your words for ${owner}, or press Enter to let it go on.\n`);
      return this.#ask(`${owner}> `, signal);
    });
  }

  async #choose(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    this.#write(`\n${shownQuestionText(question)}\n`);
    question.options.forEach((option, index) => {
      const mark = option.key === question.recommended ? ' (recommended)' : '';
      this.#write(`  ${index + 1}. ${option.key}: ${shownLabel(option)}${mark}\n`);
      const description = shownDescription(option);
      if (description) this.#write(`     ${oneLine(description)}\n`);
    });
    this.#write(`  ${question.options.length + 1}. ${OTHER}: type your words\n`);
    for (;;) {
      const picked = await this.#ask(`${question.id}> `, signal);
      const byNumber = question.options[Number(picked) - 1];
      const byKey = question.options.find((option) => option.key === picked);
      const option = byNumber ?? byKey;
      const isOther = picked === OTHER || Number(picked) === question.options.length + 1;
      if (!option && !isOther) {
        this.#write('Pick a number or a key from the list.\n');
        continue;
      }
      const words = await this.#ask(option ? `Enter keeps "${shownLabel(option)}", or add your words: ` : 'Your words: ', signal);
      const text = option && (words === '' || isListPick(question, words)) ? option.label : words;
      const checked = checkWords(text);
      if (checked.kind === 'refused') {
        this.#write(`${checked.message}\n`);
        continue;
      }
      const chosen = { id: question.id, key: option ? option.key : OTHER, words: checked.line };
      this.#write(`${answerLine(question, chosen)}\n`);
      return chosen;
    }
  }

  async #allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    this.#write(`\n${permission.title || `Permission for ${permission.tool}`}\n`);
    this.#write(`  ${permission.tool}: ${permission.inputText} (input ${permission.inputHash})\n`);
    this.#write(`  allow or deny, within ${minutes} minutes\n`);
    for (;;) {
      const answer = (await this.#ask('allow/deny> ', signal)).toLowerCase();
      if (answer === 'allow' || answer === 'deny') return answer;
      this.#write('Type allow or deny.\n');
    }
  }
}

export function processTerminal(redactor: Redactor): LineTerminal {
  return new LineTerminal(process.stdin, process.stdout, redactor, process.stdin.isTTY === true);
}

export function absentTerminal(redactor: Redactor): LineTerminal {
  return new LineTerminal(process.stdin, process.stdout, redactor, false);
}

export type ViewTerminalOptions = { specId?: string; view: RunViewFactory };

type OpenAnswer = { resolve(answer: PromptAnswer): void; reject(error: Error): void };

export class ViewTerminal implements OwnerTerminal {
  readonly present = true;
  readonly #factory: RunViewFactory;
  #view: RunView | undefined;
  readonly #specId: string;
  readonly #open = new Map<string, OpenAnswer>();
  #idle: IdleLine | undefined;
  #controls: OwnerControls | undefined;
  #count = 0;
  #closed = false;

  constructor(options: ViewTerminalOptions) {
    this.#specId = options.specId ?? '';
    this.#factory = options.view;
  }

  listen(idle: IdleLine): void {
    this.#idle = idle;
    if (!this.#closed) this.#opened();
  }

  print(line: string): void {
    this.show({ kind: 'line', line });
  }

  show(event: ViewEvent): void {
    if (!this.#closed) this.#opened().show(event);
  }

  transcript(event: TranscriptEvent): void {
    this.show(event);
  }

  control(controls: OwnerControls): void {
    this.#controls = controls;
  }

  showMode(mode: PermissionMode): void {
    this.show({ kind: 'mode', mode });
  }

  async words(owner: string, signal: AbortSignal): Promise<string> {
    const answer = await this.#ask((id) => ({ id, specId: this.#specId, owner, kind: 'words' }), signal);
    if (answer.kind !== 'words') throw new Error(`no words for ${owner}`);
    return answer.words;
  }

  async choose(question: ShownQuestion, signal: AbortSignal, owner = ''): Promise<ChosenAnswer> {
    const answer = await this.#ask((id) => ({ id, specId: this.#specId, owner, kind: 'question', questions: [question] }), signal);
    const chosen = answer.kind === 'question' ? answer.answers[0] : undefined;
    if (!chosen) throw new Error(`no answer to ${question.id}`);
    return chosen;
  }

  async allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, owner = ''): Promise<PermissionAnswer> {
    const answer = await this.#ask((id) => ({ id, specId: this.#specId, owner, kind: 'permission', permission, minutes }), signal);
    if (answer.kind !== 'permission') throw new Error(`no answer to the permission for ${permission.tool}`);
    return answer.answer;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    const open = [...this.#open.values()];
    this.#open.clear();
    for (const waiting of open) waiting.reject(new Error('the terminal closed'));
    this.#view?.close();
  }

  #opened(): RunView {
    this.#view ??= this.#factory({
      answer: (id, answer) => this.#answered(id, answer),
      ownerLine: (line) => this.#idle?.(line),
      interrupt: (owner) => {
        const reply = this.#controls?.interrupt(owner);
        if (reply !== undefined) this.print(reply);
      },
      switchMode: () => this.#controls?.switchMode(),
    });
    return this.#view;
  }

  #ask(prompt: (id: string) => OpenPrompt, signal: AbortSignal): Promise<PromptAnswer> {
    if (this.#closed) return Promise.reject(new Error('the terminal is closed'));
    if (signal.aborted) return Promise.reject(new Error('aborted'));
    this.#count += 1;
    const id = `p${this.#count}`;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.#settle(id);
        reject(new Error('aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#open.set(id, {
        resolve: (answer) => {
          signal.removeEventListener('abort', onAbort);
          resolve(answer);
        },
        reject: (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      this.show({ kind: 'prompt', prompt: prompt(id) });
    });
  }

  #answered(id: string, answer: PromptAnswer): void {
    const open = this.#open.get(id);
    if (!open) return;
    this.#settle(id);
    open.resolve(answer);
  }

  #settle(id: string): void {
    this.#open.delete(id);
    this.show({ kind: 'prompt-closed', id });
  }
}
