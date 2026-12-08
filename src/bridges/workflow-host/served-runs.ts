import type { Clock } from '../../lib/clock/index.ts';
import type { ProgressEvent, AnswerResult, RemoteOwnerChannel, RunMeter, RunRow, OpenPrompt, PromptAnswer, ViewEvent } from '../../core/process-engine/values/index.ts';
import type { HumanChannel, ProgressSink } from '../../core/process-engine/io/index.ts';
import type { EngineConfig, ExecutionRegistry } from '../../core/process-engine/runtime/index.ts';
import type { RunSshAgents } from '../../mastra/workflows/run-control.ts';
import type { EngineResult } from '../../mastra/workflows/run-engine.ts';
import { endRun, type OpenHooks, type OpenedRun, type RunWiring, type SpecParts } from '../../mastra/workflows/run-session.ts';
import { readStatus, type RunSnapshot, type RunStore } from '../../mastra/workflows/run-store.ts';
import { type ExecutionHangup, type HangupCause, type HangupDecided, type HangupExit, type HangupOutcome, type HangupSignal, hangupHandler, serveHangup } from '../../core/process-engine/runtime/index.ts';

export type ServedChannel = HumanChannel &
  RemoteOwnerChannel & {
    progress(event: ProgressEvent): void;
    meters(): RunMeter[];
    lastEventAt(): Date | undefined;
  };

export type ServedRunsOptions = Pick<EngineConfig<ServedChannel>, 'humanChannels'> & {
  registry: ExecutionRegistry<undefined, OpenedRun>;
  sshAgents(specId: string): RunSshAgents;
  processes(): SpecParts['processes'];
};

type ServedRun = { run: OpenedRun; hangup: ExecutionHangup; hungUp: Promise<void> | undefined };

type HostedStart = { kind: 'busy' } | { kind: 'ended'; ownEnd: EngineResult | undefined };

export type ServedHangupDecided = (workflowRunId: string, outcome: HangupOutcome) => void;

export const NO_RUN = 'no run of this spec is open in the server';
export const WORKFLOW_ENDED = 'the workflow run ended before its step closed the run';

const STAYS_IN_PROCESS = () => {};

export class ServedRuns {
  readonly #options: ServedRunsOptions;
  readonly #channels = new Map<string, ServedChannel>();
  readonly #runs: ExecutionRegistry<undefined, OpenedRun>;
  readonly #served = new WeakMap<OpenedRun, ServedRun>();
  readonly #ownEnds = new Map<string, EngineResult>();
  readonly #followers = new Map<string, Set<(event: ViewEvent) => void>>();
  #hangupDecided: ServedHangupDecided | undefined;

  constructor(options: ServedRunsOptions) {
    this.#options = options;
    this.#runs = options.registry;
  }

  wired(base: RunWiring, hangupDecided?: ServedHangupDecided): RunWiring {
    this.#hangupDecided = hangupDecided;
    return {
      ...base,
      specParts: (specId) => this.#specParts(specId),
      progress: (specId) => this.#progress(specId, base.progress(specId)),
      onOpen: (run) => this.#opened(run),
      hostReserved: (workflowRunId) => this.#runs.reserved(workflowRunId),
    };
  }

  #specParts(specId: string): SpecParts {
    const channel = this.#options.humanChannels(specId);
    channel.follow((event) => {
      for (const follower of this.#followers.get(specId) ?? []) follower(event);
    });
    this.#channels.set(specId, channel);
    return { terminal: channel, processes: this.#options.processes(), sshAgents: this.#options.sshAgents(specId) };
  }

  #progress(specId: string, sink: ProgressSink): ProgressSink {
    return {
      event: (progress: ProgressEvent) => {
        sink.event(progress);
        this.#channels.get(specId)?.progress(progress);
      },
      hold: () => sink.hold(),
      release: () => sink.release(),
    };
  }

  #opened(run: OpenedRun): OpenHooks {
    const specId = run.request.specId;
    const workflowRunId = run.hostKey;
    const hangup = hangupHandler(run.control.hangupSteps(STAYS_IN_PROCESS, this.#decided(workflowRunId)));
    const served: ServedRun = {
      run,
      hungUp: undefined,
      hangup: (cause: HangupCause) => {
        served.hungUp ??= hangup(cause).catch(() => undefined);
        return served.hungUp;
      },
    };
    this.#served.set(run, served);
    this.#runs.open(specId, workflowRunId, () => run);
    return {
      detach: () => this.#runs.close(specId, run),
      hungUp: () => served.hungUp ?? Promise.resolve(),
      ended: (result) => {
        if (workflowRunId !== undefined) this.#ownEnds.set(workflowRunId, result);
      },
    };
  }

  #decided(workflowRunId: string | undefined): HangupDecided | undefined {
    const mark = this.#hangupDecided;
    if (!mark || workflowRunId === undefined) return undefined;
    return (outcome) => mark(workflowRunId, outcome);
  }

  #servedRuns(): ServedRun[] {
    return this.#runs.scopes().flatMap((run) => this.#served.get(run) ?? []);
  }

  #hosted(workflowRunId: string): ServedRun | undefined {
    const run = this.#runs.hosted(workflowRunId);
    return run === undefined ? undefined : this.#served.get(run);
  }

  count(): number {
    return this.#servedRuns().length;
  }

  async starting(workflowRunId: string, start: () => Promise<void>): Promise<HostedStart> {
    if (!this.#runs.reserve(workflowRunId)) return { kind: 'busy' };
    let ownEnd: EngineResult | undefined;
    try {
      await start();
    } finally {
      ownEnd = await this.#workflowEnded(workflowRunId);
    }
    return { kind: 'ended', ownEnd };
  }

  async cancel(workflowRunId: string): Promise<void> {
    await this.#hosted(workflowRunId)?.hangup('cancel');
  }

  async #workflowEnded(workflowRunId: string): Promise<EngineResult | undefined> {
    const served = this.#hosted(workflowRunId);
    if (served) {
      await served.hangup('cancel');
      await endRun(served.run, { status: 'failed', reason: WORKFLOW_ENDED });
    }
    this.#runs.withdraw(workflowRunId);
    const ownEnd = this.#ownEnds.get(workflowRunId);
    this.#ownEnds.delete(workflowRunId);
    return ownEnd;
  }

  hangups(): ExecutionHangup[] {
    return this.#servedRuns().map((served) => served.hangup);
  }

  exitOnHangup(exit: HangupExit, clock: Clock): (signal: HangupSignal) => Promise<void> {
    return serveHangup(() => this.hangups(), exit, clock);
  }

  #open(specId: string): ServedChannel | undefined {
    return this.#runs.scope(specId) === undefined ? undefined : this.#channels.get(specId);
  }

  prompts(specId: string): OpenPrompt[] {
    return this.#open(specId)?.openPrompts() ?? [];
  }

  answer(specId: string, promptId: string, answer: PromptAnswer): AnswerResult {
    const channel = this.#channels.get(specId);
    if (!channel) return { kind: 'unknown-prompt' };
    return channel.answer(promptId, answer);
  }

  tell(specId: string, line: string): string {
    const channel = this.#open(specId);
    return channel ? channel.tell(line) : NO_RUN;
  }

  interrupt(specId: string, owner: string): string {
    const channel = this.#open(specId);
    return channel ? channel.interrupt(owner) : NO_RUN;
  }

  switchMode(specId: string): string {
    const channel = this.#open(specId);
    return channel ? channel.switchMode() : NO_RUN;
  }

  follow(specId: string, listener: (event: ViewEvent) => void): () => void {
    const channel = this.#open(specId);
    channel?.follow(listener)();
    const followers = this.#followers.get(specId) ?? new Set();
    followers.add(listener);
    this.#followers.set(specId, followers);
    return () => {
      followers.delete(listener);
    };
  }

  async rows(store: RunStore): Promise<RunRow[]> {
    const latest = new Map<string, RunSnapshot>();
    for (const snapshot of await store.bySpec()) latest.set(snapshot.specId, snapshot);
    return [...latest.values()].map((snapshot) => this.#row(snapshot));
  }

  #row(snapshot: RunSnapshot): RunRow {
    const open = this.#open(snapshot.specId);
    const row: RunRow = { specId: snapshot.specId, runId: snapshot.runId, status: readStatus(snapshot), meters: open?.meters() ?? [], openPrompts: open?.openPrompts().length ?? 0 };
    if (snapshot.step) row.step = snapshot.step;
    if (snapshot.stop) row.stop = snapshot.stop;
    const last = this.#channels.get(snapshot.specId)?.lastEventAt();
    if (last) row.lastEventAt = last.toISOString();
    return row;
  }
}
