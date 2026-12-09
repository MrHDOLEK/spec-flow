import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { oneLine, type ProgressEvent } from '../../core/process-engine/values/index.ts';
import type { ProgressSink } from '../../core/process-engine/io/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { progressLine, progressLineFields, shortWhat } from './progress-line.ts';
import { errorText } from '../../lib/error-text/index.ts';

const OWNER_ONLY_FOLDER = 0o700;
const OWNER_ONLY_FILE = 0o600;

export type ProgressPrinterOptions = { logPath: string; print: (line: string) => void; redactor: Redactor };

export class ProgressPrinter implements ProgressSink {
  readonly #options: ProgressPrinterOptions;
  readonly #waiting: string[] = [];
  #held = 0;
  #logFailed = false;
  #logPrivate = false;

  constructor(options: ProgressPrinterOptions) {
    this.#options = options;
  }

  event(progress: ProgressEvent): void {
    const { redactor } = this.#options;
    const what = shortWhat(oneLine(redactor.redact(progress.what)));
    const line = redactor.redact(progressLine({ ...progressLineFields(progress), what }));
    this.#append(line);
    this.#show(line);
  }

  hold(): void {
    this.#held += 1;
  }

  release(): void {
    if (this.#held === 0) return;
    this.#held -= 1;
    if (this.#held > 0) return;
    for (const line of this.#waiting.splice(0)) this.#options.print(line);
  }

  #show(line: string): void {
    if (this.#held > 0) this.#waiting.push(line);
    else this.#options.print(line);
  }

  #append(line: string): void {
    try {
      if (!this.#logPrivate) {
        mkdirSync(dirname(this.#options.logPath), { recursive: true, mode: OWNER_ONLY_FOLDER });
        chmodSync(dirname(this.#options.logPath), OWNER_ONLY_FOLDER);
      }
      appendFileSync(this.#options.logPath, `${line}\n`, { mode: OWNER_ONLY_FILE });
      if (!this.#logPrivate) chmodSync(this.#options.logPath, OWNER_ONLY_FILE);
      this.#logPrivate = true;
    } catch (error) {
      if (this.#logFailed) return;
      this.#logFailed = true;
      const reason = errorText(error);
      this.#show(`progress log not written: ${this.#options.logPath}: ${reason}`);
    }
  }
}
