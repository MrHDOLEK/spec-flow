import { AsyncLocalStorage } from 'node:async_hooks';
import { ActorProcesses } from '../actor-launch/actor-processes.ts';
import type { ProgressEvent, ProgressSink } from '../flow-contracts/progress-events.ts';
import type { AnswerResult, RunRow } from '../flow-contracts/remote-owner.ts';
import type { OpenPrompt, PromptAnswer, ViewEvent } from '../flow-contracts/run-view.ts';
import type { RunSshAgents } from '../mastra/workflows/run-control.ts';
import type { EngineResult } from '../mastra/workflows/run-engine.ts';
import { endRun, type OpenHooks, type OpenedRun, type RunWiring, type SpecParts } from '../mastra/workflows/run-session.ts';
import { readStatus, type RunSnapshot, type RunStore } from '../mastra/workflows/run-store.ts';
import { type HangupCause, type HangupDecided, type HangupOutcome, hangupHandler, type RunHangup } from '../owner-prompts/hangup.ts';
import { RemoteOwnerTerminal } from '../owner-prompts/remote-owner.ts';

export type ServedRunsOptions = {
  questionMinutes: number;
  sshAgents(specId: string): RunSshAgents;
};

type ServedRun = { run: OpenedRun; hangup: RunHangup; hungUp: Promise<void> | undefined };

export type ServedHangupDecided = (workflowRunId: string, outcome: HangupOutcome) => void;

export const NO_RUN = 'no run of this spec is open in the server';
export const WORKFLOW_ENDED = 'the workflow run ended before its step closed the run';

const STAYS_IN_PROCESS = () => {};

export class ServedRuns {
  readonly #options: ServedRunsOptions;
  readonly #channels = new Map<string, RemoteOwnerTerminal>();
  readonly #runs = new Map<string, ServedRun>();
  readonly #byWorkflowRun = new Map<string, ServedRun>();
  readonly #ownEnds = new Map<string, EngineResult>();
  readonly #workflowRun = new AsyncLocalStorage<string>();
  readonly #followers = new Map<string, Set<(event: ViewEvent) => void>>();
  #hangupDecided: ServedHangupDecided | undefined;

  constructor(options: ServedRunsOptions) {
    this.#options = options;
  }

  wired(base: RunWiring, hangupDecided?: ServedHangupDecided): RunWiring {
    this.#hangupDecided = hangupDecided;
    return {
      ...base,
      specParts: (specId) => this.#specParts(specId),
      progress: (specId) => this.#progress(specId, base.progress(specId)),
      onOpen: (run) => this.#opened(run),
    };
  }

  #specParts(specId: string): SpecParts {
    const channel = new RemoteOwnerTerminal({ specId, questionMinutes: this.#options.questionMinutes });
    channel.follow((event) => {
      for (const follower of this.#followers.get(specId) ?? []) follower(event);
    });
    this.#channels.set(specId, channel);
    return { terminal: channel, processes: new ActorProcesses(), sshAgents: this.#options.sshAgents(specId) };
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
    const workflowRunId = this.#workflowRun.getStore();
    const hangup = hangupHandler(run.control.hangupSteps(STAYS_IN_PROCESS, this.#decided(workflowRunId)));
    const served: ServedRun = {
      run,
      hungUp: undefined,
      hangup: (cause: HangupCause) => {
        served.hungUp ??= hangup(cause).catch(() => undefined);
        return served.hungUp;
      },
    };
    this.#runs.set(specId, served);
    if (workflowRunId !== undefined) this.#byWorkflowRun.set(workflowRunId, served);
    return {
      detach: () => {
        if (this.#runs.get(specId) === served) this.#runs.delete(specId);
        if (workflowRunId !== undefined && this.#byWorkflowRun.get(workflowRunId) === served) this.#byWorkflowRun.delete(workflowRunId);
      },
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

  count(): number {
    return this.#runs.size;
  }

  starting<T>(workflowRunId: string, start: () => Promise<T>): Promise<T> {
    return this.#workflowRun.run(workflowRunId, start);
  }

  async cancel(workflowRunId: string): Promise<void> {
    await this.#byWorkflowRun.get(workflowRunId)?.hangup('cancel');
  }

  async workflowEnded(workflowRunId: string): Promise<EngineResult | undefined> {
    const served = this.#byWorkflowRun.get(workflowRunId);
    if (served) {
      await served.hangup('cancel');
      await endRun(served.run, { status: 'failed', reason: WORKFLOW_ENDED });
    }
    const ownEnd = this.#ownEnds.get(workflowRunId);
    this.#ownEnds.delete(workflowRunId);
    return ownEnd;
  }

  hangups(): RunHangup[] {
    return [...this.#runs.values()].map((served) => served.hangup);
  }

  prompts(specId: string): OpenPrompt[] {
    return this.#runs.has(specId) ? (this.#channels.get(specId)?.openPrompts() ?? []) : [];
  }

  answer(specId: string, promptId: string, answer: PromptAnswer): AnswerResult {
    const channel = this.#channels.get(specId);
    if (!channel) return { kind: 'unknown-prompt' };
    return channel.answer(promptId, answer);
  }

  tell(specId: string, line: string): string {
    const channel = this.#runs.has(specId) ? this.#channels.get(specId) : undefined;
    return channel ? channel.tell(line) : NO_RUN;
  }

  interrupt(specId: string, owner: string): string {
    const channel = this.#runs.has(specId) ? this.#channels.get(specId) : undefined;
    return channel ? channel.interrupt(owner) : NO_RUN;
  }

  switchMode(specId: string): string {
    const channel = this.#runs.has(specId) ? this.#channels.get(specId) : undefined;
    return channel ? channel.switchMode() : NO_RUN;
  }

  follow(specId: string, listener: (event: ViewEvent) => void): () => void {
    const channel = this.#runs.has(specId) ? this.#channels.get(specId) : undefined;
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
    const open = this.#runs.has(snapshot.specId) ? this.#channels.get(snapshot.specId) : undefined;
    const row: RunRow = { specId: snapshot.specId, runId: snapshot.runId, status: readStatus(snapshot), meters: open?.meters() ?? [], openPrompts: open?.openPrompts().length ?? 0 };
    if (snapshot.step) row.step = snapshot.step;
    if (snapshot.stop) row.stop = snapshot.stop;
    const last = this.#channels.get(snapshot.specId)?.lastEventAt();
    if (last) row.lastEventAt = last.toISOString();
    return row;
  }
}
