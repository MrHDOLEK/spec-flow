import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import type { HumanChannel, IdleLine } from '#engine/io';
import { answerLine, type ChosenAnswer, checkWords, type PermissionAnswer, type ShownPermission, type ShownQuestion, shownDescription, shownLabel, shownQuestionText, takesWordsOnly } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';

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

type KeptLine = { readonly line: string; readonly duringPrompt: boolean };

function notSentLine(count: number): string {
  return `not sent: ${count} ${count === 1 ? 'line' : 'lines'} typed during the question`;
}

export class LineChannel implements HumanChannel {
  readonly present: boolean;
  readonly #input: Readable;
  readonly #output: Writable;
  readonly #redactor: Redactor;
  readonly #buffered: KeptLine[] = [];
  #closed = false;
  #ended = false;
  #prompting = 0;
  #asking = 0;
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
    this.#buffered.push({ line, duringPrompt: this.#asking > 0 });
  }

  #flushIdle(): void {
    const idle = this.#idle;
    if (!idle || this.#prompting > 0) return;
    for (const kept of this.#buffered.splice(0)) idle(kept.line);
  }

  #dropTypedDuringPrompt(): void {
    const kept = this.#buffered.splice(0);
    const dropped = kept.filter((entry) => entry.duringPrompt).length;
    this.#buffered.push(...kept.filter((entry) => !entry.duringPrompt));
    if (dropped > 0) this.print(notSentLine(dropped));
  }

  #nextLine(signal: AbortSignal): Promise<string> {
    this.#start();
    const buffered = this.#buffered.shift();
    if (buffered !== undefined) return Promise.resolve(buffered.line);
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
    if (this.#prompting === 0) this.#dropTypedDuringPrompt();
    this.#flushIdle();
  }

  async #prompt<T>(signal: AbortSignal, show: () => Promise<T>): Promise<T> {
    let asking = !signal.aborted;
    const stopAsking = () => {
      if (!asking) return;
      asking = false;
      this.#asking -= 1;
    };
    if (asking) this.#asking += 1;
    signal.addEventListener('abort', stopAsking, { once: true });
    this.hold();
    try {
      return await show();
    } finally {
      signal.removeEventListener('abort', stopAsking);
      stopAsking();
      this.release();
    }
  }

  choose(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    return this.#prompt(signal, () => this.#choose(question, signal));
  }

  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal): Promise<PermissionAnswer> {
    return this.#prompt(signal, () => this.#allowOrDeny(permission, minutes, signal));
  }

  words(asker: string, signal: AbortSignal): Promise<string> {
    return this.#prompt(signal, async () => {
      this.#write(`\nYou interrupted ${asker}. Type your words for ${asker}, or press Enter to let it go on.\n`);
      return this.#ask(`${asker}> `, signal);
    });
  }

  async #typedWords(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    for (;;) {
      const checked = checkWords(await this.#ask('Your words: ', signal));
      if (checked.kind === 'line') return { id: question.id, key: OTHER, words: checked.line };
      this.#write(`${checked.message}\n`);
    }
  }

  async #choose(question: ShownQuestion, signal: AbortSignal): Promise<ChosenAnswer> {
    this.#write(`\n${shownQuestionText(question)}\n`);
    if (takesWordsOnly(question)) {
      const typed = await this.#typedWords(question, signal);
      this.#write(`${answerLine(question, typed)}\n`);
      return typed;
    }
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

export function terminalLineChannel(redactor: Redactor): LineChannel {
  return new LineChannel(process.stdin, process.stdout, redactor, process.stdin.isTTY === true);
}

export function absentLineChannel(redactor: Redactor): LineChannel {
  return new LineChannel(process.stdin, process.stdout, redactor, false);
}
