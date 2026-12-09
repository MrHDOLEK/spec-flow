import type { AgentRunner, HumanChannel } from '#engine/io';
import { AgentTurn, type BranchEnd, ONWARD, type OpinionParts, RoutedSteps, SecondOpinion, type StepRoutes, TaskStep, type TaskWork, TURN_DONE, type TurnParts } from '#engine/operators';
import type { AgentProfile, EngineResult, LaunchLevel, SessionStart, TurnEnd } from '#engine/values';
import type { TestCommand } from '../io/index.ts';
import { changeReady, reviewApproved, reviewFound, testsFailed, testsPassed } from '../reducers/index.ts';
import { nextCodingStep, reviewVerdict, turnResult, withinRounds } from '../rules/index.ts';
import {
  CODING_HUNG_UP,
  CODING_RUNNER,
  CODING_STEP,
  CODING_SUCCESS,
  type CodingRunner,
  type CodingStep,
  coderPrompt,
  REVIEW_SILENT,
  reviewerPrompt,
  roundsUsed,
} from '../values/index.ts';
import { type CodingRecord, codingTurnHost } from './coding-turn-host.ts';

export type CodingTurns = {
  readonly runners: Readonly<Record<CodingRunner, AgentRunner>>;
  readonly profiles: Readonly<Record<CodingRunner, AgentProfile>>;
  readonly folder: string;
  readonly launch: LaunchLevel;
};

export type CodingStepParts = {
  readonly record: CodingRecord;
  readonly turns: CodingTurns;
  readonly tests: TestCommand;
  readonly human: HumanChannel;
  readonly roundLimit: number;
  readonly signal: AbortSignal;
};

type CodingTurn = {
  readonly step: CodingStep;
  readonly runner: CodingRunner;
  readonly prompt: string;
  readonly start: SessionStart;
  readonly session: string | undefined;
};

type Taken = BranchEnd<EngineResult>;

function endedWith(result: EngineResult): Taken {
  return { kind: 'ended', end: result };
}

export class CodingSteps {
  readonly #parts: CodingStepParts;
  readonly #turns: AgentTurn<CodingTurn>;

  constructor(parts: CodingStepParts) {
    this.#parts = parts;
    this.#turns = new AgentTurn(this.#turnParts());
  }

  steps(): Promise<EngineResult> {
    return new RoutedSteps(this.#routes()).steps();
  }

  #routes(): StepRoutes<CodingStep, EngineResult> {
    const { record, roundLimit, signal } = this.#parts;
    return {
      held: async () => (signal.aborted ? endedWith(CODING_HUNG_UP) : ONWARD),
      route: async () => {
        const step = nextCodingStep(record.state);
        return step === undefined ? { kind: 'ended' } : { kind: 'step', step };
      },
      within: (step) => withinRounds(record.state, step, roundLimit),
      take: (step) => this.#take(step),
      ended: () => CODING_SUCCESS,
      beyond: () => roundsUsed(roundLimit),
    };
  }

  async #take(step: CodingStep): Promise<Taken> {
    const taken = await this.#stepOf(step);
    await this.#parts.record.save();
    return taken;
  }

  #stepOf(step: CodingStep): Promise<Taken> {
    if (step === CODING_STEP.coder) return this.#coder();
    if (step === CODING_STEP.tests) return new TaskStep<Taken>([this.#testWork()], ONWARD).run();
    return new SecondOpinion(this.#review()).opinion();
  }

  async #coder(): Promise<Taken> {
    const { record, signal } = this.#parts;
    const session = record.state.sessions[CODING_STEP.coder];
    const turn: CodingTurn = {
      step: CODING_STEP.coder,
      runner: CODING_RUNNER.coder,
      prompt: coderPrompt(record.state.task, record.state.sentBack),
      start: session === undefined ? 'first' : 'go-on',
      session,
    };
    const end = await this.#turns.take(turn, signal);
    const stopped = turnResult(CODING_STEP.coder, end);
    if (stopped !== undefined) return endedWith(stopped);
    record.apply(changeReady(record.state));
    return ONWARD;
  }

  #testWork(): TaskWork<Taken> {
    const { record, tests, turns, signal } = this.#parts;
    return {
      run: async () => {
        const verdict = await tests.verdict(turns.folder, signal);
        record.apply(verdict.kind === 'passed' ? testsPassed() : testsFailed(verdict.lastLines));
        return ONWARD;
      },
    };
  }

  #review(): OpinionParts<TurnEnd, Taken> {
    const { record, signal } = this.#parts;
    const turn: CodingTurn = { step: CODING_STEP.review, runner: CODING_RUNNER.reviewer, prompt: reviewerPrompt(record.state.task), start: 'fresh', session: undefined };
    return {
      due: async () => ONWARD,
      asked: () => this.#turns.take(turn, signal),
      findings: (end) => (end.kind === 'ended' ? end.text : undefined),
      keep: async (text) => {
        const verdict = reviewVerdict(text);
        record.apply(verdict.kind === 'approved' ? reviewApproved() : reviewFound(verdict.lines));
        return ONWARD;
      },
      unheard: async (end) => endedWith(turnResult(CODING_STEP.review, end) ?? REVIEW_SILENT),
    };
  }

  #turnParts(): TurnParts<CodingTurn> {
    const { record, turns, human, signal } = this.#parts;
    return {
      opening: async (turn) => turn,
      runner: (turn) => turns.runners[turn.runner],
      request: (turn) => ({ step: turn.step, cwd: turns.folder, prompt: turn.prompt, profile: turns.profiles[turn.runner], launch: turns.launch, skills: [], start: turn.start, session: turn.session }),
      host: (turn) => codingTurnHost(record, turn.step, human, signal),
      away: async () => {},
      withdrawn: async () => {},
      closing: async () => {},
      following: async () => TURN_DONE,
    };
  }
}
