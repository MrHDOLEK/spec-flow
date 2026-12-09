import type { AgentRunner, TurnHost, TurnRequest } from '#engine/io';
import { AgentTurn, type BranchEnd, ONWARD, RoutedSteps, SecondOpinion, TURN_DONE } from '#engine/operators';
import type { AgentProfile, EngineResult, LaunchLevel, TurnEnd } from '#engine/values';
import { nextResearchStep, reportVerdict } from '../rules/index.ts';
import {
  ABORTED_STOP,
  ABORTED_TEXT,
  BEYOND_ROUTE,
  CHECK_FAILED_STOP,
  CHECK_STEP,
  checkPrompt,
  DONE_STEP,
  missingMarkText,
  REPORT_WRITTEN,
  RESEARCHER_STEP,
  type ResearchStep,
  researcherPrompt,
  SEND_BACK_LIMIT,
  sentBackTooOftenText,
  turnFailedText,
  turnStoppedText,
} from '../values/index.ts';
import type { ResearchRecord } from './research-record.ts';

export type ResearchLaunch = { readonly runner: AgentRunner; readonly profile: AgentProfile };

export type LaunchHold = { readonly stop: string; readonly detail: string };

export type ResearchStepParts = {
  readonly record: ResearchRecord;
  readonly cwd: string;
  readonly launchLevel: LaunchLevel;
  readonly steps: readonly string[];
  launch(step: ResearchStep): ResearchLaunch;
  host(step: ResearchStep): TurnHost;
  held(): LaunchHold | undefined;
};

type ResearchTurn = { readonly step: ResearchStep; readonly prompt: string; readonly launch: ResearchLaunch };

type StepEnd = BranchEnd<EngineResult>;

function ended(end: EngineResult): StepEnd {
  return { kind: 'ended', end };
}

function stoppedBy(step: ResearchStep, end: TurnEnd): StepEnd {
  if (end.kind === 'failed') return ended({ status: 'failed', reason: turnFailedText(step, end.reason) });
  return ended({ status: 'suspended', stop: end.kind, detail: turnStoppedText(step, end.kind) });
}

function checkStoppedBy(end: TurnEnd): StepEnd {
  if (end.kind === 'failed') return ended({ status: 'suspended', stop: CHECK_FAILED_STOP, detail: turnFailedText(CHECK_STEP, end.reason) });
  return stoppedBy(CHECK_STEP, end);
}

export class ResearchSteps {
  readonly #parts: ResearchStepParts;
  readonly #turns: AgentTurn<ResearchTurn>;

  constructor(parts: ResearchStepParts) {
    this.#parts = parts;
    this.#turns = new AgentTurn<ResearchTurn>({
      opening: async (turn) => turn,
      runner: (turn) => turn.launch.runner,
      request: (turn) => this.#request(turn),
      host: (turn) => parts.host(turn.step),
      away: async () => parts.record.save(),
      withdrawn: async () => undefined,
      closing: async () => parts.record.save(),
      following: async () => TURN_DONE,
    });
  }

  steps(signal: AbortSignal): Promise<EngineResult> {
    const { record } = this.#parts;
    return new RoutedSteps<ResearchStep, EngineResult>({
      held: async () => (signal.aborted ? ended({ status: 'suspended', stop: ABORTED_STOP, detail: ABORTED_TEXT }) : (this.#heldEnd() ?? ONWARD)),
      route: async () => {
        const next = nextResearchStep(record.state);
        return next === undefined ? { kind: 'ended' } : { kind: 'step', step: next };
      },
      within: (step) => this.#parts.steps.includes(step),
      take: (step) => (step === RESEARCHER_STEP ? this.#researched(signal) : this.#checked(signal)),
      ended: () => ({ status: 'success' }),
      beyond: () => ({ status: 'failed', reason: BEYOND_ROUTE }),
    }).steps();
  }

  #request(turn: ResearchTurn): TurnRequest {
    const session = this.#parts.record.state.sessions[turn.step];
    return {
      step: turn.step,
      cwd: this.#parts.cwd,
      prompt: turn.prompt,
      profile: turn.launch.profile,
      launch: this.#parts.launchLevel,
      skills: [],
      start: session === undefined ? 'first' : 'go-on',
      session,
    };
  }

  #turn(step: ResearchStep, prompt: string): ResearchTurn {
    return { step, prompt, launch: this.#parts.launch(step) };
  }

  #heldEnd(): StepEnd | undefined {
    const hold = this.#parts.held();
    return hold === undefined ? undefined : ended({ status: 'suspended', stop: hold.stop, detail: hold.detail });
  }

  async #taken(turn: ResearchTurn, signal: AbortSignal): Promise<TurnEnd> {
    const end = await this.#turns.take(turn, signal);
    const hold = this.#parts.held();
    return hold === undefined || end.kind !== 'ended' ? end : { kind: 'stopped', session: end.session, stop: hold.stop };
  }

  #stopped(step: ResearchStep, end: TurnEnd): StepEnd {
    return this.#heldEnd() ?? (step === CHECK_STEP ? checkStoppedBy(end) : stoppedBy(step, end));
  }

  async #researched(signal: AbortSignal): Promise<StepEnd> {
    const { record } = this.#parts;
    const end = await this.#taken(this.#turn(RESEARCHER_STEP, researcherPrompt(record.state.topic, record.state.findings)), signal);
    if (end.kind !== 'ended') return this.#stopped(RESEARCHER_STEP, end);
    if (!record.state.marks.includes(REPORT_WRITTEN)) return ended({ status: 'failed', reason: missingMarkText(RESEARCHER_STEP) });
    record.apply({ kind: 'fields-set', fields: { step: CHECK_STEP, report: record.state.report === '' ? end.text : record.state.report } });
    await record.save();
    return ONWARD;
  }

  #checked(signal: AbortSignal): Promise<StepEnd> {
    const { record } = this.#parts;
    return new SecondOpinion<TurnEnd, StepEnd>({
      due: async () => ONWARD,
      asked: () => this.#taken(this.#turn(CHECK_STEP, checkPrompt(record.state.topic, record.state.report)), signal),
      findings: (opinion) => (opinion.kind === 'ended' ? opinion.text : undefined),
      keep: (text) => this.#kept(text),
      unheard: async (opinion) => this.#stopped(CHECK_STEP, opinion),
    }).opinion();
  }

  async #kept(text: string): Promise<StepEnd> {
    const { record } = this.#parts;
    const verdict = reportVerdict(text);
    if (verdict.kind === 'accepted') {
      record.apply({ kind: 'fields-set', fields: { step: DONE_STEP, verdict: text.trim() } });
      await record.save();
      return ONWARD;
    }
    record.apply({ kind: 'element-added', field: 'findings', element: verdict.findings });
    if (record.state.findings.length >= SEND_BACK_LIMIT) {
      await record.save();
      return ended({ status: 'failed', reason: sentBackTooOftenText() });
    }
    record.apply({ kind: 'fields-set', fields: { step: RESEARCHER_STEP, report: '', marks: [] } });
    await record.save();
    return ONWARD;
  }
}
