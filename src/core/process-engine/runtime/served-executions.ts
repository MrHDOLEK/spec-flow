import type { Clock } from '../../../lib/clock/index.ts';
import type { AnswerResult, OpenPrompt, ProgressEvent, PromptAnswer, RemoteHumanChannel, AgentMeter, HostedRow, ViewEvent } from '../values/index.ts';
import type { HumanChannel, ProgressSink } from '../io/index.ts';
import type { EngineConfig } from './engine-config.ts';
import type { ExecutionRegistry } from './execution-registry.ts';
import { type ExecutionHangup, type HangupCause, type HangupDecided, type HangupExit, type HangupOutcome, type HangupSignal, serveHangup } from './hang-up.ts';

export type ServedChannel = HumanChannel &
  RemoteHumanChannel & {
    progress(event: ProgressEvent): void;
    meters(): AgentMeter[];
    lastEventAt(): Date | undefined;
  };

export type HostedScopes<Scope> = {
  subjectOf(scope: Scope): string;
  hostKeyOf(scope: Scope): string | undefined;
  hangupOf(scope: Scope, decided: HangupDecided | undefined): ExecutionHangup;
  endFailed(scope: Scope): Promise<void>;
};

export type ServedExecutionsOptions<Scope, Parts> = Pick<EngineConfig<ServedChannel>, 'humanChannels'> & {
  readonly registry: ExecutionRegistry<undefined, Scope>;
  readonly scopes: HostedScopes<Scope>;
  readonly noneOpen: string;
  parts(subject: string): Parts;
};

export type ServedOpening<Parts> = { readonly channel: ServedChannel; readonly parts: Parts };

export type ServedHooks<End> = { detach(): void; hungUp(): Promise<void>; ended(result: End): void };

export type HostedStart<End> = { kind: 'busy' } | { kind: 'ended'; ownEnd: End | undefined };

export type HostedHangupDecided = (hostKey: string, outcome: HangupOutcome) => void;

export type StoredRow = Omit<HostedRow, 'meters' | 'openPrompts' | 'lastEventAt'>;

type Served<Scope> = { scope: Scope; hangup: ExecutionHangup; hungUp: Promise<void> | undefined };

export class ServedExecutions<Scope extends object, Parts, End> {
  readonly #options: ServedExecutionsOptions<Scope, Parts>;
  readonly #channels = new Map<string, ServedChannel>();
  readonly #registry: ExecutionRegistry<undefined, Scope>;
  readonly #served = new WeakMap<Scope, Served<Scope>>();
  readonly #ownEnds = new Map<string, End>();
  readonly #followers = new Map<string, Set<(event: ViewEvent) => void>>();

  constructor(options: ServedExecutionsOptions<Scope, Parts>) {
    this.#options = options;
    this.#registry = options.registry;
  }

  opening(subject: string): ServedOpening<Parts> {
    const channel = this.#options.humanChannels(subject);
    channel.follow((event) => {
      for (const follower of this.#followers.get(subject) ?? []) follower(event);
    });
    this.#channels.set(subject, channel);
    return { channel, parts: this.#options.parts(subject) };
  }

  progressOf(subject: string, sink: ProgressSink): ProgressSink {
    return {
      event: (progress: ProgressEvent) => {
        sink.event(progress);
        this.#channels.get(subject)?.progress(progress);
      },
      hold: () => sink.hold(),
      release: () => sink.release(),
    };
  }

  opened(scope: Scope, decided?: HostedHangupDecided): ServedHooks<End> {
    const { scopes } = this.#options;
    const subject = scopes.subjectOf(scope);
    const hostKey = scopes.hostKeyOf(scope);
    const hangup = scopes.hangupOf(scope, decided && hostKey !== undefined ? (outcome) => decided(hostKey, outcome) : undefined);
    const served: Served<Scope> = {
      scope,
      hungUp: undefined,
      hangup: (cause: HangupCause) => {
        served.hungUp ??= hangup(cause).catch(() => undefined);
        return served.hungUp;
      },
    };
    this.#served.set(scope, served);
    this.#registry.open(subject, hostKey, () => scope);
    return {
      detach: () => this.#registry.close(subject, scope),
      hungUp: () => served.hungUp ?? Promise.resolve(),
      ended: (result) => {
        if (hostKey !== undefined) this.#ownEnds.set(hostKey, result);
      },
    };
  }

  reserved(hostKey: string): boolean {
    return this.#registry.reserved(hostKey);
  }

  #servedScopes(): Served<Scope>[] {
    return this.#registry.scopes().flatMap((scope) => this.#served.get(scope) ?? []);
  }

  #hosted(hostKey: string): Served<Scope> | undefined {
    const scope = this.#registry.hosted(hostKey);
    return scope === undefined ? undefined : this.#served.get(scope);
  }

  count(): number {
    return this.#servedScopes().length;
  }

  async starting(hostKey: string, start: () => Promise<void>): Promise<HostedStart<End>> {
    if (!this.#registry.reserve(hostKey)) return { kind: 'busy' };
    let ownEnd: End | undefined;
    try {
      await start();
    } finally {
      ownEnd = await this.#hostEnded(hostKey);
    }
    return { kind: 'ended', ownEnd };
  }

  async cancel(hostKey: string): Promise<void> {
    await this.#hosted(hostKey)?.hangup('cancel');
  }

  async #hostEnded(hostKey: string): Promise<End | undefined> {
    const served = this.#hosted(hostKey);
    if (served) {
      await served.hangup('cancel');
      await this.#options.scopes.endFailed(served.scope);
    }
    this.#registry.withdraw(hostKey);
    const ownEnd = this.#ownEnds.get(hostKey);
    this.#ownEnds.delete(hostKey);
    return ownEnd;
  }

  hangups(): ExecutionHangup[] {
    return this.#servedScopes().map((served) => served.hangup);
  }

  exitOnHangup(exit: HangupExit, clock: Clock): (signal: HangupSignal) => Promise<void> {
    return serveHangup(() => this.hangups(), exit, clock);
  }

  #open(subject: string): ServedChannel | undefined {
    return this.#registry.scope(subject) === undefined ? undefined : this.#channels.get(subject);
  }

  prompts(subject: string): OpenPrompt[] {
    return this.#open(subject)?.openPrompts() ?? [];
  }

  answer(subject: string, promptId: string, answer: PromptAnswer): AnswerResult {
    const channel = this.#channels.get(subject);
    if (!channel) return { kind: 'unknown-prompt' };
    return channel.answer(promptId, answer);
  }

  tell(subject: string, line: string): string {
    const channel = this.#open(subject);
    return channel ? channel.tell(line) : this.#options.noneOpen;
  }

  interrupt(subject: string, asker: string): string {
    const channel = this.#open(subject);
    return channel ? channel.interrupt(asker) : this.#options.noneOpen;
  }

  switchMode(subject: string): string {
    const channel = this.#open(subject);
    return channel ? channel.switchMode() : this.#options.noneOpen;
  }

  follow(subject: string, listener: (event: ViewEvent) => void): () => void {
    const channel = this.#open(subject);
    channel?.follow(listener)();
    const followers = this.#followers.get(subject) ?? new Set();
    followers.add(listener);
    this.#followers.set(subject, followers);
    return () => {
      followers.delete(listener);
    };
  }

  rowOf(stored: StoredRow): HostedRow {
    const open = this.#open(stored.subject);
    const row: HostedRow = { subject: stored.subject, rowId: stored.rowId, status: stored.status, meters: open?.meters() ?? [], openPrompts: open?.openPrompts().length ?? 0 };
    if (stored.step) row.step = stored.step;
    if (stored.stop) row.stop = stored.stop;
    const last = this.#channels.get(stored.subject)?.lastEventAt();
    if (last) row.lastEventAt = last.toISOString();
    return row;
  }
}
