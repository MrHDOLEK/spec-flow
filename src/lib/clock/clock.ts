export interface Clock {
  now(): number;
  after(ms: number, signal?: AbortSignal): Promise<void>;
}

const LONGEST_TIMER_MS = 2 ** 31 - 1;

function settlesAtOnce(ms: number): boolean {
  return !(ms > 0);
}

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }

  after(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (settlesAtOnce(ms)) {
        resolve();
        return;
      }
      const end = Date.now() + ms;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const withdraw = () => {
        clearTimeout(timer);
        reject(signal?.reason);
      };
      const arm = () => {
        const left = end - Date.now();
        if (left > 0) {
          timer = setTimeout(arm, Math.min(left, LONGEST_TIMER_MS));
          return;
        }
        signal?.removeEventListener('abort', withdraw);
        resolve();
      };
      signal?.addEventListener('abort', withdraw, { once: true });
      if (Number.isFinite(end)) arm();
    });
  }
}

type Wait = { readonly at: number; readonly done: () => void };

function nextTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export class ManualClock implements Clock {
  #now: number;
  #waits: Wait[] = [];
  #advancing = false;

  constructor(start = 0) {
    this.#now = start;
  }

  now(): number {
    return this.#now;
  }

  openWaits(): number {
    return this.#waits.length;
  }

  after(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (settlesAtOnce(ms)) {
        resolve();
        return;
      }
      const wait: Wait = {
        at: this.#now + ms,
        done: () => {
          signal?.removeEventListener('abort', withdraw);
          resolve();
        },
      };
      const withdraw = () => {
        this.#waits = this.#waits.filter((other) => other !== wait);
        reject(signal?.reason);
      };
      this.#waits.push(wait);
      signal?.addEventListener('abort', withdraw, { once: true });
    });
  }

  async advance(ms: number): Promise<void> {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`ManualClock.advance takes a finite span of 0 ms or more, not ${ms}`);
    if (this.#advancing) throw new Error('ManualClock.advance is already running: await it before the next advance');
    this.#advancing = true;
    try {
      await this.#stepTo(this.#now + ms);
    } finally {
      this.#advancing = false;
    }
  }

  async #stepTo(end: number): Promise<void> {
    for (;;) {
      await nextTurn();
      const next = this.#firstDue(end);
      if (next === undefined) break;
      this.#waits = this.#waits.filter((wait) => wait !== next);
      this.#now = next.at;
      next.done();
    }
    this.#now = end;
  }

  #firstDue(end: number): Wait | undefined {
    return this.#waits.reduce<Wait | undefined>((first, wait) => (wait.at <= end && (first === undefined || wait.at < first.at) ? wait : first), undefined);
  }
}
