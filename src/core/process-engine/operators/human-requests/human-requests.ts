import type { Clock } from '../../../../lib/clock/index.ts';
import { DeadlineWaits, type WaitEnd } from '../../../../lib/deadline-waits/index.ts';
import type { HumanChannel } from '../../io/index.ts';
import type { AskedKind, AskedRequest, AwayReason, ChosenAnswer, RequestOutcome, WordsOutcome } from '../../values/index.ts';

export type HumanRequestsOptions<Request, Stop extends string> = {
  readonly channel: HumanChannel;
  readonly clock: Clock;
  readonly permissionMinutes: number;
  readonly stops: Readonly<Record<AskedKind, Stop>>;
  askerOf(request: Request): string;
  onWait?(request: Request): void;
  onAnswer?(request: Request): void;
  onShow?(request: Request): void;
  onHide?(request: Request): void;
};

export type RequestsSuspension<Request, Stop extends string> = { stop: Stop; head: Request; queued: Request[] };

type Entry<Request> = { readonly request: Request; withdrawn: boolean };

const MINUTE_MS = 60_000;

const NO_WORDS: WordsOutcome = { kind: 'words', words: '' };

function goesOnWithout(request: AskedRequest): boolean {
  return request.kind === 'words';
}

function withdrawnOutcome(request: AskedRequest): RequestOutcome {
  return goesOnWithout(request) ? NO_WORDS : { kind: 'withdrawn' };
}

function endedOutcome(request: AskedRequest, end: WaitEnd<RequestOutcome>): RequestOutcome {
  if (end.kind === 'settled') return end.reply;
  if (end.kind === 'withdrawn') return withdrawnOutcome(request);
  return goesOnWithout(request) ? NO_WORDS : { kind: 'away', reason: 'timeout' };
}

export class HumanRequests<Request extends AskedRequest, Stop extends string = string> {
  readonly #options: HumanRequestsOptions<Request, Stop>;
  readonly #waits: DeadlineWaits<Entry<Request>, RequestOutcome>;
  readonly #entries: Entry<Request>[] = [];
  #showing = false;
  #ended: AwayReason | undefined;
  #suspension: RequestsSuspension<Request, Stop> | undefined;
  #headAbort: AbortController | undefined;

  constructor(options: HumanRequestsOptions<Request, Stop>) {
    this.#options = options;
    this.#waits = new DeadlineWaits(options.clock);
  }

  get permissionMinutes(): number {
    return this.#options.permissionMinutes;
  }

  pending(): Request[] {
    return this.#entries.map((entry) => entry.request);
  }

  suspension(): RequestsSuspension<Request, Stop> | undefined {
    return this.#suspension;
  }

  ask(request: Request): Promise<RequestOutcome> {
    if (this.#ended !== undefined) return Promise.resolve({ kind: 'away', reason: this.#ended });
    const entry: Entry<Request> = { request, withdrawn: false };
    const end = this.#waits.open(entry, this.#waitMs(request));
    void end.then((ended) => {
      if (ended.kind === 'expired') this.#expired(request);
    });
    this.#entries.push(entry);
    this.#options.onWait?.(request);
    if (this.#options.channel.present) void this.#drain();
    else this.#endAll('no-terminal');
    return end.then((ended) => endedOutcome(request, ended));
  }

  withdraw(asker: string): number {
    const head = this.#entries[0];
    const asked = this.#entries.filter((entry) => this.#options.askerOf(entry.request) === asker);
    for (const entry of asked) {
      if (entry === head && this.#showing) {
        entry.withdrawn = true;
        this.#headAbort?.abort();
        continue;
      }
      this.#entries.splice(this.#entries.indexOf(entry), 1);
      this.#options.onAnswer?.(entry.request);
      this.#waits.withdraw(entry);
    }
    return asked.length;
  }

  hangup(): RequestsSuspension<Request, Stop> | undefined {
    if (this.#ended !== undefined) return this.#suspension;
    this.#options.channel.close();
    this.#endAll('hangup');
    return this.#suspension;
  }

  #waitMs(request: AskedRequest): number {
    const minutes = request.kind === 'permission' ? this.#options.permissionMinutes : this.#options.channel.questionMinutes;
    return minutes === undefined ? Number.POSITIVE_INFINITY : minutes * MINUTE_MS;
  }

  #expired(request: AskedRequest): void {
    this.#headAbort?.abort();
    if (!goesOnWithout(request)) this.#endAll('timeout');
  }

  async #drain(): Promise<void> {
    if (this.#showing) return;
    this.#showing = true;
    try {
      while (this.#ended === undefined && this.#entries.length > 0) {
        const head = this.#entries[0];
        if (!head) break;
        const outcome = await this.#show(head);
        if (this.#ended !== undefined) break;
        this.#entries.shift();
        this.#options.onAnswer?.(head.request);
        if (head.withdrawn) this.#waits.withdraw(head);
        else this.#waits.settle(head, outcome);
      }
    } finally {
      this.#showing = false;
    }
  }

  async #show(entry: Entry<Request>): Promise<RequestOutcome> {
    const abort = new AbortController();
    this.#headAbort = abort;
    const { channel } = this.#options;
    channel.hold?.();
    this.#options.onShow?.(entry.request);
    this.#waits.shown(entry);
    try {
      return await this.#answer(entry.request, abort.signal);
    } catch {
      if (goesOnWithout(entry.request) && this.#ended === undefined) return NO_WORDS;
      return { kind: 'away', reason: this.#ended ?? 'hangup' };
    } finally {
      this.#headAbort = undefined;
      this.#options.onHide?.(entry.request);
      channel.release?.();
    }
  }

  async #answer(request: Request, signal: AbortSignal): Promise<RequestOutcome> {
    const { channel } = this.#options;
    const asker = this.#options.askerOf(request);
    const asked: AskedRequest = request;
    if (asked.kind === 'question') {
      const answers: ChosenAnswer[] = [];
      for (const question of asked.questions) answers.push(await channel.choose(question, signal, asker));
      return { kind: 'answered', answers };
    }
    if (asked.kind === 'words') return { kind: 'words', words: channel.words ? await channel.words(asker, signal) : '' };
    return { kind: await channel.allowOrDeny(asked.permission, this.#options.permissionMinutes, signal, asker) };
  }

  #endAll(reason: AwayReason): void {
    if (this.#ended !== undefined) return;
    this.#ended = reason;
    this.#headAbort?.abort();
    const [head, ...queued] = this.#entries.map((entry) => entry.request);
    if (head) this.#suspension = { stop: this.#options.stops[head.kind], head, queued };
    for (const entry of this.#entries.splice(0)) this.#waits.settle(entry, { kind: 'away', reason });
  }
}
