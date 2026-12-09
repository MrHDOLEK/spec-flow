import {
  ACTOR,
  ACTOR_COLUMNS,
  ACTOR_CRITIC_LEVELS,
  ACTOR_NOTE_TITLES,
  acceptedLinesLine,
  actionsAnsweredAsk,
  actionsWaitingText,
  type Actor,
  actorAfter,
  actorFailedText,
  type ActorOutcome,
  type ActorStep,
  ACTORS,
  agentCountOf,
  agentCountQuestion,
  ARCHIVE_FACT,
  ARCHIVE_QUESTION,
  ARCHIVE_YES,
  archiveDecisionLine,
  archiveSkippedLine,
  autoAnswerQuestions,
  BODY_WRITTEN,
  BOUNDARY_CRITICS,
  type BoundaryCritic,
  boundaryAsk,
  boundaryEndedLine,
  boundaryOwner,
  boundaryStartedLine,
  boundaryUnendedText,
  chosenArchivePlace,
  CLARIFY_ASK,
  CLARIFY_SECTION,
  CLOSE_ASK,
  CLOSE_SEQUENCE,
  closeCommitFailedText,
  closedLeavingAutoLine,
  closeStoppedLine,
  CLOSING_STEP,
  LAUNCH_WRITES_HAND_OFF,
  type ClosingActor,
  contextLimitLine,
  criticAsk,
  criticOwner,
  CRITIQUE_SECTION,
  CRITIQUE_SETTLED,
  doneLine,
  failedAfterCloseLine,
  FEEDBACK_ASK,
  FINAL_REVIEW_ACCEPTED,
  FINAL_REVIEW_BODY_ASK,
  FINAL_REVIEW_WAITS_ON_OWNER,
  finalReviewQuestion,
  findingsBlock,
  finished,
  FIX_ROW,
  foreignMessage,
  freshPrompt,
  GO_ON_PROMPT,
  handOffAway,
  handOffQuestion,
  HUNG_UP,
  interruptedInstruction,
  INTERRUPTED,
  isActor,
  isActorCalledStop,
  joinAsk,
  laneAsk,
  laneBackAsk,
  laneFailedText,
  laneNotStartedText,
  LAUNCH_STEP,
  LEAVING_AUTO,
  type LimitKind,
  lineText,
  LOG_LINE,
  logLines,
  LOOP_BRANCH,
  loopBranchName,
  loopLimitDecisionLine,
  loopLimitQuestion,
  nextActor,
  noFinalReview,
  noLaunchText,
  noOutcomeText,
  noProgressText,
  NOT_A_FIX,
  orderIndex,
  OWNER_ALLOWED,
  OWNER_DENIED,
  OWNER_INTERRUPTED,
  OWNER_ROUND_LIVE,
  OWNER_WORDS_DETAIL,
  ownerAcceptedLine,
  acceptedRiskLine,
  assumedDecisionLine,
  CONTEXT_LIMIT_ENDED,
  freshSessionLine,
  POSTMORTEM_ASK,
  postmortemFailedText,
  reentriesAcceptedLine,
  resumedAfterLine,
  ownerWordsLine,
  pausedRowQuestions,
  pausedRows,
  pausedRowsWaitingText,
  type PendingPrompt,
  permissionAnsweredLine,
  phaseSpanName,
  POSTMORTEM_ACTION,
  postmortemActionQuestions,
  type PromptOwner,
  QA_RED_LINE,
  QUESTION_ANSWERED,
  questionBlocks,
  questionsWaitingText,
  reachedLimitOf,
  requestBeforeRunnerText,
  reviewerUnfinished,
  rowShownText,
  rowSkippedText,
  RUN_OWNER,
  runAnswerLine,
  runCountStop,
  type RunStep,
  settleAsk,
  SLICE_RESUMED_ASK,
  slicesWithoutCount,
  SPEC_KIT,
  SPEC_LOG,
  type SpecFacts,
  STEP_PHASE,
  stepMessage,
  type StepPhase,
  STOP,
  type Suspension,
  TURN_ROLE,
  WORK_ASK,
  WORK_WRITTEN,
} from '../values/index.ts';
import { bumpActor, checkLoop, closingActor, extendLimit, freshSessionPrompt, type GuardResult, type RunMachine, runNote, type SliceWorktrees, type TurnRunners } from '../io/index.ts';
import { ownerAgentCount, stepProfile } from '../rules/index.ts';
import {
  actionTicks,
  clarifyAfterCritic,
  criticLevel,
  dueBoundaryCritics,
  feedbackAfterBoundaryCritics,
  feedbackFirstLine,
  findingsSettled,
  hasLine,
  keptSliceLines,
  liveAskRoundOpen,
  MAX_SLICES_AT_ONCE,
  type PlannedSlice,
  planSlices,
  reentryWaiting,
  sinceLastEntry,
  slicesBack,
} from '../reducers/index.ts';
import { acceptedCounts, foreignLines, lineCountsOf } from '#engine/reducers';
import {
  type ActionAttachment,
  type ActionReport,
  type CallVerdict,
  type ChosenAnswer,
  type ContextLimitEnd,
  type DeepReadonly,
  type EngineResult,
  type LaunchLevel,
  NO_PROGRESS,
  type PermissionOutcome,
  type ReachedLimit,
  resumedTurn,
  type SequenceFacts,
  type ShownPermission,
  type ShownQuestion,
  type TurnEnd,
  type TurnRole,
  type WordsOutcome,
} from '#engine/values';
import {
  type ActionItemParts,
  actionReportLine,
  AgentTurn,
  type BranchEnd,
  contextText,
  type Decided,
  DecidedLoop,
  GATE_AWAY,
  type GateAsked,
  HumanGate,
  ItemStopped,
  type LoopBranches,
  ONWARD,
  type OpinionParts,
  ParallelSteps,
  RoutedSteps,
  SecondOpinion,
  type SequenceRecord,
  type StepBranches,
  type StepRoutes,
  stepContext,
  TaskStep,
  type TaskWork,
  TURN_DONE,
  type TurnFollowing,
  turnFollowUp,
  type TurnParts,
  turnSkills,
  withActionItems,
} from '#engine/operators';
import type { TurnHost, TurnRequest } from '#engine/io';
import { modeNamed } from '#engine/rules';
import { CLOSE_STEP_ITEMS, type CloseWork, closeSaga } from './close-saga.ts';
import type { RunControl } from './run-control.ts';

export type EngineDeps<Machine extends RunMachine, Tracing> = {
  control: RunControl<Machine>;
  runners: TurnRunners<Machine, Tracing>;
  worktrees: SliceWorktrees;
  specText: () => Promise<string>;
};

type Phase = StepPhase;

type LaunchEnd = Exclude<ActorOutcome, { kind: 'interrupted' }>;

export type SliceRun = { slice: string; kind: LaunchEnd['kind']; reason?: string };

export type DeveloperLead =
  | { kind: 'result'; result: EngineResult }
  | { kind: 'slices'; slices: PlannedSlice[]; concurrency: number };

type SliceLead = { kind: 'result'; result: EngineResult | undefined } | Extract<DeveloperLead, { kind: 'slices' }>;

const SLICES_DUE: EngineResult = { status: 'continue' };

const DONE = 'done';

type NextStep = RunStep | typeof DONE;

type RoutedStep = { next: RunStep; facts: SpecFacts };

type LoopPhase = Exclude<Phase, typeof STEP_PHASE.finished>;

const NO_PROGRESS_LIMIT = 2;

type HandOffChoice = 'fresh' | 'go-on';

type PausedRow = ReturnType<typeof pausedRows>[number];

type HandOffEnd = Extract<ContextLimitEnd, { kind: 'hand-off' }>;

type PermissionPrompt = DeepReadonly<Extract<PendingPrompt, { kind: 'permission' }>>;

type LaunchStep<Tracing> = ActorStep<Tracing>;

type AfterLimit<Tracing> = { kind: 'again'; step: LaunchStep<Tracing> } | { kind: 'outcome'; outcome: LaunchEnd };

type TurnText = { sessionId: string; text: string };

type LeftAgentAnswers = { kind: 'moved'; result: EngineResult | undefined } | { kind: 'stayed' };

const STAYED: LeftAgentAnswers = { kind: 'stayed' };

type ChangedAnswer = { readonly actor: Actor; readonly words: string };

const ASKED_EACH: LaunchLevel = 'ask-each';

const LAUNCH_JUDGES_CALLS: CallVerdict = { kind: 'defer' };


function freshStep<Tracing>(step: LaunchStep<Tracing>, prompt: string): LaunchStep<Tracing> {
  const { resumeSession: _resumeSession, ...fresh } = step;
  return { ...fresh, prompt, contextStart: 'fresh' };
}

function outcomeText(outcome: ActorOutcome): string {
  return outcome.kind === 'failed' ? '' : outcome.text;
}

function launchEnd(outcome: ActorOutcome): LaunchEnd {
  return outcome.kind === 'interrupted' ? { kind: 'ended', sessionId: outcome.sessionId, text: outcome.text } : outcome;
}

function endedText(outcome: LaunchEnd): string | undefined {
  return outcome.kind === 'ended' ? outcome.text : undefined;
}

function criticAgain<Tracing>(step: LaunchStep<Tracing>): LaunchStep<Tracing> {
  const { resumeSession: _resumeSession, contextStart: _contextStart, ...again } = step;
  return again;
}

function shownPermission(prompt: PermissionPrompt): ShownPermission {
  return { tool: prompt.tool, inputText: prompt.detail.replace(/^[^:]+: /, '').replace(/ \(input .*$/, ''), inputHash: prompt.inputHash, title: prompt.title };
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim() !== '')?.trim().slice(0, 160) ?? DONE;
}

export class SpecRunEngine<Machine extends RunMachine = RunMachine, Tracing = unknown> {
  readonly #deps: EngineDeps<Machine, Tracing>;
  #inFlight = 0;
  #slicesOutside = false;
  #sliceStop: SliceRun | undefined;

  constructor(deps: EngineDeps<Machine, Tracing>) {
    this.#deps = deps;
  }

  get #control(): RunControl<Machine> {
    return this.#deps.control;
  }

  async #logs(): Promise<Record<string, string[]>> {
    const logs: Record<string, string[]> = {};
    for (const actor of ACTORS) logs[actor] = logLines(await this.#control.record.noteText(actor));
    logs[SPEC_LOG] = (await this.#control.record.specLog()).filter((line) => LOG_LINE.test(line));
    return logs;
  }

  async baseline(): Promise<void> {
    const checkedCounts = lineCountsOf(await this.#logs());
    this.#control.apply({ kind: 'fields-set', fields: { checkedCounts, writtenLines: [], checkedAt: new Date(this.#control.clock.now()).toISOString() } });
    await this.#control.save();
  }

  async checkForeign(acceptLines: boolean, atResume = false): Promise<EngineResult | undefined> {
    const logs = await this.#logs();
    const snapshot = this.#control.snapshot;
    const foreign = foreignLines(logs, snapshot.checkedCounts, snapshot.writtenLines.map(({ note, line }) => ({ document: note, line })));
    if (foreign.length === 0) {
      await this.baseline();
      return undefined;
    }
    const note = await runNote(this.#control.record, snapshot.actor);
    if (!acceptLines) {
      const detail = `${foreign.length} line(s): ${foreign.map((entry) => `${entry.document}: ${lineText(entry.line)}`).join(' | ')}`;
      if (atResume) return { status: 'suspended', stop: STOP.foreignLine, detail, message: foreignMessage(snapshot.specId, foreign) };
      await this.#control.suspend(note, { stop: STOP.foreignLine, detail });
      const result = await this.#finishSuspend();
      return { status: 'suspended', stop: STOP.foreignLine, detail: result?.status === 'suspended' ? result.detail : detail, message: foreignMessage(snapshot.specId, foreign) };
    }
    for (const [source, count] of Object.entries(acceptedCounts(foreign))) {
      const into = source === SPEC_LOG ? note : source;
      await this.#control.own.noteLog(into, acceptedLinesLine(count, source));
    }
    await this.baseline();
    return undefined;
  }

  async #closingActor(): Promise<ClosingActor> {
    return closingActor(this.#control.record);
  }

  async #next(facts: SpecFacts): Promise<NextStep> {
    if (facts.status === 'done') return this.#control.snapshot.postmortem === 'done' ? 'done' : CLOSING_STEP.postmortem;
    if (facts.status !== 'todo' && isActor(facts.step)) return facts.step;
    const notes = new Map<string, string | undefined>();
    for (const actor of ACTORS) notes.set(actor, await this.#control.record.noteText(actor));
    const next = nextActor({ step: facts.step, status: facts.status }, (actor) => finished(notes.get(actor)));
    return next === 'closed' ? 'done' : next;
  }

  async runUntil(last: RunStep): Promise<EngineResult> {
    return new RoutedSteps(this.#stepRoutes(last)).steps();
  }

  #stepRoutes(last: RunStep): StepRoutes<RoutedStep, EngineResult> {
    return {
      held: async () => this.#stepEnd(await this.#finishSuspend()),
      route: async () => {
        const facts = await this.#control.record.spec();
        const next = await this.#next(facts);
        return next === 'done' ? { kind: 'ended' } : { kind: 'step', step: { next, facts } };
      },
      within: (step) => orderIndex(step.next) <= orderIndex(last),
      take: async (step) => this.#stepEnd(await this.#runStep(step.next, step.facts)),
      ended: () => ({ status: 'success' }),
      beyond: () => ({ status: 'continue' }),
    };
  }

  #stepEnd(result: EngineResult | undefined): BranchEnd<EngineResult> {
    return result === undefined ? ONWARD : { kind: 'ended', end: result };
  }

  async #finishSuspend(): Promise<EngineResult | undefined> {
    await this.#control.settled();
    const suspension = this.#control.suspended();
    if (!suspension) return undefined;
    const snapshot = this.#control.snapshot;
    if (snapshot.status === 'suspended') return { status: 'suspended', stop: suspension.stop, detail: suspension.detail };
    const actor = snapshot.actor;
    if (suspension.stop === STOP.closeStopped && actor !== CLOSING_STEP.postmortem) {
      await this.#control.own.bump('done', 'doing', closeStoppedLine(suspension.detail));
    } else if (isActor(actor) && suspension.stop !== STOP.loopLimit && suspension.stop !== STOP.foreignLine) {
      const reason =
        suspension.stop === STOP.clarify
          ? questionsWaitingText(snapshot.openQuestions.length)
          : `${suspension.stop}: ${suspension.detail}`;
      await this.#control.own.bump(actor, 'blocked', reason);
    }
    this.#control.apply({ kind: 'fields-set', fields: { status: 'suspended' } });
    await this.#control.save();
    return { status: 'suspended', stop: suspension.stop, detail: suspension.detail };
  }

  #shownCut(text: string, characters: number): string {
    return this.#control.redactor.redact(text).slice(0, characters);
  }

  async #fail(actor: string, reason: string): Promise<EngineResult> {
    if (this.#control.hangingUp()) return { status: 'failed', reason: INTERRUPTED };
    if (isActor(actor) || (await this.#control.record.spec()).status !== 'done') {
      await this.#control.own.bump(isActor(actor) ? actor : 'done', 'blocked', reason);
    } else {
      await this.#control.own.noteLog(await this.#closingActor(), failedAfterCloseLine(reason));
    }
    this.#control.apply({ kind: 'fields-set', fields: { status: 'failed' } });
    await this.#control.save();
    return { status: 'failed', reason };
  }

  async #prompt(instruction: string, folder = ''): Promise<string> {
    const facts = await this.#control.record.spec();
    return stepMessage({ specId: facts.id, title: facts.title, folder: folder || facts.repo, branch: facts.branch, date: this.#control.today(), instruction });
  }

  async #actorPrompt(actor: Actor, instruction: string): Promise<string> {
    const live = liveAskRoundOpen(await this.#control.record.noteText(actor)) ? OWNER_ROUND_LIVE : '';
    return this.#prompt(`${instruction}${live}`);
  }

  async #launch(step: LaunchStep<Tracing>): Promise<LaunchEnd> {
    if (this.#control.hangingUp()) return { kind: 'failed', sessionId: '', reason: HUNG_UP };
    if (this.#inFlight === 0 && (await this.checkForeign(false))) {
      const suspension = this.#control.suspended() ?? { stop: STOP.foreignLine, detail: '' };
      return { kind: 'suspended', sessionId: '', suspension, text: '' };
    }
    this.#inFlight += 1;
    this.#control.signs.launchStarted();
    try {
      return await this.#agentTurn(step);
    } finally {
      this.#inFlight -= 1;
      this.#control.signs.launchEnded();
    }
  }

  async #agentTurn(step: LaunchStep<Tracing>): Promise<LaunchEnd> {
    let requested: TurnRequest | undefined;
    let launched: ActorOutcome | undefined;
    let ended: LaunchEnd | undefined;
    const parts: TurnParts<LaunchStep<Tracing>> = {
      opening: (turn) => this.#opened(turn),
      runner: (turn) => {
        requested = this.#turnRequest(turn);
        launched = undefined;
        return this.#deps.runners({
          run: this.#control.machine,
          step: turn,
          profile: requested.profile,
          ended: (outcome) => {
            launched = outcome;
          },
        });
      },
      request: (turn) => {
        if (requested === undefined) throw new Error(requestBeforeRunnerText(turn.owner));
        return requested;
      },
      host: (turn) => this.#turnHost(turn),
      away: async () => {},
      withdrawn: async () => {},
      closing: (turn) => this.#closed(turn),
      following: async (turn, end): Promise<TurnFollowing<LaunchStep<Tracing>>> => {
        if (launched === undefined) throw new Error(noLaunchText(turn.owner));
        const after = await this.#afterTurn(turn, end, launched);
        if (after.kind === 'again') return { kind: 'again', turn: after.step };
        ended = after.outcome;
        return TURN_DONE;
      },
    };
    await new AgentTurn(parts).take(step, new AbortController().signal);
    if (ended === undefined) throw new Error(noOutcomeText(step.owner));
    return ended;
  }

  #turnRequest(step: LaunchStep<Tracing>): TurnRequest {
    const control = this.#control;
    const profile = stepProfile(control.policy, { ...step, specId: control.specId });
    return {
      step: step.step,
      cwd: step.cwd,
      prompt: step.prompt,
      profile,
      launch: modeNamed(control.permissionModes, control.permissionMode())?.launch ?? ASKED_EACH,
      skills: turnSkills({ loadsSkills: true }, profile.skills).inRequest,
      start: step.contextStart ?? 'first',
      session: step.resumeSession,
    };
  }

  #turnHost(step: LaunchStep<Tracing>): TurnHost {
    const control = this.#control;
    let session = step.resumeSession ?? '';
    return {
      sessionStarted: (started) => {
        session = started;
        control.sessionStarted(step.owner, started);
      },
      appendClaimed: async (document, line) => {
        await control.writing(document, (recorder) => control.record.noteLog(document, line, recorder));
        control.wrote(document, line);
      },
      askHuman: (questions) => control.askOwner({ owner: step.owner, sessionId: session }, step.noteActor, [...questions]),
      decideCall: async () => LAUNCH_JUDGES_CALLS,
      stopRequested: (stop, line, entry) => control.stopRequested(step.noteActor, stop, line, entry),
      handOff: async () => LAUNCH_WRITES_HAND_OFF,
    };
  }

  async #afterTurn(step: LaunchStep<Tracing>, end: TurnEnd, outcome: ActorOutcome): Promise<AfterLimit<Tracing>> {
    const followUp = turnFollowUp(end);
    const turn: TurnText = { sessionId: outcome.sessionId, text: outcomeText(outcome) };
    if (followUp.kind === 'asks-words') return this.#afterInterrupt(step, turn);
    const limit = reachedLimitOf(outcome);
    if (followUp.kind === 'meets-limit' && limit !== undefined) return this.#afterContextLimit(step, turn, limit);
    return { kind: 'outcome', outcome: launchEnd(outcome) };
  }

  async #afterInterrupt(step: LaunchStep<Tracing>, turn: TurnText): Promise<AfterLimit<Tracing>> {
    await this.#control.own.noteLog(step.noteActor, OWNER_INTERRUPTED);
    return this.#wordsGate(step, turn);
  }

  #wordsGate(step: LaunchStep<Tracing>, turn: TurnText): Promise<AfterLimit<Tracing>> {
    return new HumanGate<WordsOutcome, AfterLimit<Tracing>>('turn-words', {
      ask: async () => {
        const asked = await this.#control.askWords({ owner: step.owner, sessionId: turn.sessionId }, step.noteActor);
        return asked.kind === 'away' && !this.#control.hangingUp() ? GATE_AWAY : { kind: 'answered', answer: asked };
      },
      hold: () => this.#control.suspend(step.noteActor, { stop: STOP.ownerWords, detail: OWNER_WORDS_DETAIL }),
      held: () => this.#wordsTaken(step, turn, ''),
      passed: async (asked) => {
        if (this.#control.hangingUp()) return { kind: 'outcome', outcome: { kind: 'failed', sessionId: turn.sessionId, reason: HUNG_UP } };
        return this.#wordsTaken(step, turn, asked.kind === 'words' ? asked.words : '');
      },
    }).pass();
  }

  async #wordsTaken(step: LaunchStep<Tracing>, turn: TurnText, words: string): Promise<AfterLimit<Tracing>> {
    const suspension = this.#control.suspended();
    if (suspension) return { kind: 'outcome', outcome: { kind: 'suspended', sessionId: turn.sessionId, suspension, text: turn.text } };
    return { kind: 'again', step: resumedTurn(step, turn.sessionId, await this.#prompt(interruptedInstruction(words))) };
  }

  #limitOutcome(turn: TurnText, result: EngineResult): AfterLimit<Tracing> {
    const { sessionId, text } = turn;
    const suspension = this.#control.suspended();
    if (suspension) return { kind: 'outcome', outcome: { kind: 'suspended', sessionId, suspension, text } };
    if (result.status === 'continue') return { kind: 'outcome', outcome: { kind: 'ended', sessionId, text } };
    const reason = result.status === 'failed' ? result.reason : result.status === 'refused' ? result.message : CONTEXT_LIMIT_ENDED;
    return { kind: 'outcome', outcome: { kind: 'failed', sessionId, reason } };
  }

  async #afterContextLimit(step: LaunchStep<Tracing>, outcome: TurnText, end: ReachedLimit): Promise<AfterLimit<Tracing>> {
    const own = this.#control.own;
    const line = contextLimitLine(end);
    if (line !== undefined) await own.noteLog(step.noteActor, line);
    if (end.kind === 'restart') {
      const restarted = await this.#guard(step.noteActor, () => checkLoop(own, step.noteActor, 'criticRestarts'));
      return restarted === 'passed' ? { kind: 'again', step: criticAgain(step) } : this.#limitOutcome(outcome, restarted);
    }
    const counted = await this.#guard(step.noteActor, () => checkLoop(own, step.noteActor, 'handOffs', end.name));
    if (counted !== 'passed') return this.#limitOutcome(outcome, counted);
    if (end.next !== 'fresh' && this.#control.humanAnswers(step.noteActor, handOffQuestion(end.name, end.written))) return this.#handOffGate(step, outcome, end);
    if (end.next !== 'fresh') await this.#handOffAssumed(step, end);
    return this.#handOffTaken(step, outcome, end, 'fresh');
  }

  #handOffGate(step: LaunchStep<Tracing>, outcome: TurnText, end: HandOffEnd): Promise<AfterLimit<Tracing>> {
    const question = handOffQuestion(end.name, end.written);
    return new HumanGate<readonly ChosenAnswer[], AfterLimit<Tracing>>('hand-off', {
      ask: () => this.#answered(this.#asking(step.owner), [{ id: question.id, text: question.text, options: question.options, recommended: question.recommended }]),
      hold: () => this.#control.suspend(step.noteActor, { stop: STOP.contextLimit, detail: handOffAway(end.name) }),
      held: async () => this.#limitOutcome(outcome, { status: 'continue' }),
      passed: (answers) => this.#handOffTaken(step, outcome, end, answers[0]?.key === 'go-on' ? 'go-on' : 'fresh'),
    }).pass();
  }

  async #handOffTaken(step: LaunchStep<Tracing>, outcome: TurnText, end: HandOffEnd, choice: HandOffChoice): Promise<AfterLimit<Tracing>> {
    const own = this.#control.own;
    if (choice === 'go-on') {
      return { kind: 'again', step: { ...step, resumeSession: outcome.sessionId, contextStart: 'go-on', prompt: await this.#prompt(GO_ON_PROMPT) } };
    }
    await own.noteLog(step.noteActor, freshSessionLine(end.name));
    const noteText = await this.#control.record.noteText(step.noteActor);
    return { kind: 'again', step: freshStep(step, freshPrompt(step.prompt, freshSessionPrompt(noteText, end.name))) };
  }

  async #handOffAssumed(step: LaunchStep<Tracing>, end: HandOffEnd): Promise<void> {
    const question = handOffQuestion(end.name, end.written);
    await this.#control.own.addDecision(assumedDecisionLine(step.noteActor, question, this.#control.today()));
  }

  async #opened(step: LaunchStep<Tracing>): Promise<LaunchStep<Tracing>> {
    const facts = await this.#control.record.spec();
    const known = this.#control.snapshot.sessions[step.owner];
    this.#control.apply({
      kind: 'entry-set',
      field: 'sessions',
      key: step.owner,
      entry: { role: step.role, noteActor: step.noteActor, sessionId: known?.sessionId ?? '', ...(known?.worktree ? { worktree: known.worktree } : {}) },
    });
    this.#control.apply({ kind: 'fields-set', fields: { step: step.step } });
    await this.#control.save();
    return { ...step, cwd: step.cwd || facts.repo };
  }

  async #closed(step: LaunchStep<Tracing>): Promise<void> {
    this.#control.sessionClosed(step.owner);
    await this.#control.sessionSettled(step.owner);
  }

  async #guard(actor: string, attempt: () => Promise<GuardResult>): Promise<EngineResult | 'passed'> {
    for (;;) {
      const result = await attempt();
      if (result.kind === 'passed') return 'passed';
      const answer = await this.#askLoopLimit(actor, result.limit, result.reason);
      if (answer !== 'again') return answer;
    }
  }

  #asking(owner: string): PromptOwner {
    return { owner, sessionId: this.#control.snapshot.sessions[owner]?.sessionId ?? '' };
  }

  async #answered(owner: PromptOwner, questions: ShownQuestion[]): Promise<GateAsked<readonly ChosenAnswer[]>> {
    const asked = await this.#control.promptQueue.askQuestions(owner, questions);
    return asked.kind === 'answered' ? { kind: 'answered', answer: asked.answers } : GATE_AWAY;
  }

  #heldGate(name: string, note: string, suspension: Suspension): Promise<EngineResult | undefined> {
    return new HumanGate<never, EngineResult | undefined>(name, {
      ask: async () => GATE_AWAY,
      hold: () => this.#control.suspend(note, suspension),
      held: () => this.#finishSuspend(),
      passed: async () => undefined,
    }).pass();
  }

  async #askLoopLimit(actor: string, kind: LimitKind, reason: string): Promise<EngineResult | 'again'> {
    return new HumanGate<ChosenAnswer, EngineResult | 'again'>('loop-limit', {
      ask: async () => {
        const asked = await this.#control.promptQueue.askQuestions(this.#asking(actor), [loopLimitQuestion(reason)]);
        const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
        return answer === undefined || answer.key === 'stop' ? GATE_AWAY : { kind: 'answered', answer };
      },
      hold: () => this.#control.suspend(actor, { stop: STOP.loopLimit, detail: reason }),
      held: async () => (await this.#finishSuspend()) ?? { status: 'failed', reason },
      passed: (answer) => this.#loopLimitAnswered(actor, kind, answer),
    }).pass();
  }

  async #loopLimitAnswered(actor: string, kind: LimitKind, answer: ChosenAnswer): Promise<EngineResult | 'again'> {
    const own = this.#control.own;
    const words = answer.words;
    if (answer.key === 'accept') {
      await own.sectionLine(actor, CRITIQUE_SECTION, acceptedRiskLine(words));
      await own.noteLog(actor, kind === 'reentries' ? reentriesAcceptedLine(words) : CRITIQUE_SETTLED);
      await own.bump(actor, 'doing', ownerAcceptedLine(words));
      return { status: 'continue' };
    }
    if (answer.key === 'decision') await own.sectionLine(actor, CLARIFY_SECTION, loopLimitDecisionLine(words));
    const attempts = answer.key === 'more' ? (/\d+/.exec(words)?.[0] ?? words) : '1';
    const extended = await extendLimit(own, actor, kind, attempts);
    if (extended.kind === 'refused') return this.#fail(actor, extended.message);
    if (kind !== 'reentries') await own.bump(actor, 'doing', extended.line);
    return 'again';
  }

  #findingsOf(actor: Actor): string | undefined {
    const findings = this.#control.snapshot.findings;
    const blocks = [
      findings[actor],
      ...BOUNDARY_CRITICS.map(boundaryOwner).map((name) => (findings[name] === undefined ? undefined : findingsBlock(name, findings[name] ?? ''))),
    ].filter((block): block is string => block !== undefined);
    return blocks.length > 0 ? blocks.join('\n\n') : undefined;
  }

  async #dropFindings(actor: Actor): Promise<void> {
    this.#control.apply({ kind: 'entry-dropped', field: 'findings', key: actor });
    if (actor === ACTOR.architect) for (const critic of BOUNDARY_CRITICS) this.#control.apply({ kind: 'entry-dropped', field: 'findings', key: boundaryOwner(critic) });
    await this.#control.save();
  }

  async #phase(actor: Actor): Promise<Phase> {
    const note = await this.#control.record.noteText(actor);
    if (this.#findingsOf(actor) !== undefined && findingsSettled(note)) await this.#dropFindings(actor);
    const findings = this.#findingsOf(actor);
    if (finished(note)) {
      if (dueBoundaryCritics(actor, note).length > 0) return STEP_PHASE.boundary;
      if (findings !== undefined) return STEP_PHASE.settle;
      return feedbackAfterBoundaryCritics(actor, note) ? STEP_PHASE.finished : STEP_PHASE.feedback;
    }
    const texts = sinceLastEntry(note);
    if (!hasLine(texts, WORK_WRITTEN)) return STEP_PHASE.work;
    if (actor === ACTOR.developer) {
      const slices = planSlices(await this.#deps.specText());
      const sessions = this.#control.snapshot.sessions;
      if (slices.length > 0 && slices.some((slice) => !sessions[slice.name]?.done)) return STEP_PHASE.slices;
      if (slices.length > 0 && !this.#control.snapshot.slicesJoined) return STEP_PHASE.control;
    }
    if (criticLevel(actor, note) === 'none' || hasLine(texts, CRITIQUE_SETTLED)) return STEP_PHASE.feedback;
    if (findings !== undefined) return STEP_PHASE.settle;
    if (clarifyAfterCritic(texts) && questionBlocks(await this.#control.record.clarify(actor)).length > 0) return STEP_PHASE.clarify;
    return STEP_PHASE.critic;
  }

  #entryWorks(actor: Actor, line: string): readonly TaskWork<EngineResult | undefined>[] {
    return [
      { run: async () => this.#guardEnd(await this.#guard(actor, () => bumpActor(this.#control.own, actor, 'doing', line))) },
      {
        run: async () => {
          await this.#control.own.moveCard(ACTOR_COLUMNS[actor]);
          return ONWARD;
        },
      },
    ];
  }

  async #enter(actor: Actor, line: string): Promise<EngineResult | undefined> {
    return new TaskStep<EngineResult | undefined>(this.#entryWorks(actor, line), undefined).run();
  }

  async #runStep(next: RunStep, facts: SpecFacts): Promise<EngineResult | undefined> {
    this.#control.apply({ kind: 'fields-set', fields: { actor: next } });
    await this.#control.save();
    if (next === CLOSING_STEP.close) return this.#close();
    if (next === CLOSING_STEP.postmortem) return this.#postmortem();
    if (this.#control.agentsAnswerAt(next) !== this.#control.snapshot.auto) return this.#turnAnswering();
    const waiting = reentryWaiting(next, await this.#control.record.noteText(next));
    if (waiting !== undefined || facts.status === 'todo') {
      const entered = await this.#enter(next, waiting ?? `${next} started`);
      if (entered) return entered;
    }
    if ((await this.#control.record.noteText(next)) === undefined) {
      await this.#control.own.openNote(next, ACTOR_CRITIC_LEVELS[next], ACTOR_NOTE_TITLES[next]);
    }
    return this.#cycle(next);
  }

  #guardEnd(guarded: EngineResult | 'passed'): BranchEnd<EngineResult | undefined> {
    if (guarded === 'passed') return ONWARD;
    return { kind: 'ended', end: guarded.status === 'continue' ? undefined : guarded };
  }

  async #turnAnswering(): Promise<EngineResult | undefined> {
    if (this.#control.snapshot.auto) return this.leaveAuto();
    await this.#control.own.setAuto(true, this.#control.snapshot.autonomy);
    this.#control.apply({ kind: 'fields-set', fields: { auto: true } });
    await this.#control.save();
    return undefined;
  }

  async #cycle(actor: Actor): Promise<EngineResult | undefined> {
    return new DecidedLoop(this.#loopBranches(actor), NO_PROGRESS_LIMIT).loop();
  }

  #loopBranches(actor: Actor): LoopBranches<LoopPhase, EngineResult | undefined> {
    return {
      decide: async () => {
        const phase = await this.#phase(actor);
        return phase === STEP_PHASE.finished ? { kind: 'finished' } : { kind: 'branch', branch: phase };
      },
      finish: () => this.#handOn(actor),
      mark: (decided: Decided<LoopPhase>) => this.#progressMark(actor, decided.kind === 'finished' ? STEP_PHASE.finished : decided.branch),
      take: async (phase) => this.#phaseEnd(await this.#inPhaseSpan(actor, phase, () => this.#runPhase(actor, phase))),
      held: async () => (this.#control.suspended() ? { kind: 'ended', end: await this.#finishSuspend() } : ONWARD),
      stalled: (phase) => this.#fail(actor, noProgressText(actor, phase)),
    };
  }

  #phaseEnd(result: EngineResult | undefined): BranchEnd<EngineResult | undefined> {
    if (result === SLICES_DUE) return { kind: 'ended', end: result };
    if (result) return { kind: 'ended', end: result.status === 'continue' ? undefined : result };
    return ONWARD;
  }

  async #inPhaseSpan<T>(actor: Actor, phase: Phase, work: () => Promise<T>): Promise<T> {
    return this.#control.inPhase(phaseSpanName(actor, phase), work);
  }

  async #progressMark(actor: Actor, phase: Phase): Promise<string> {
    const logs = logLines(await this.#control.record.noteText(actor)).length;
    const snapshot = this.#control.snapshot;
    const done = Object.entries(snapshot.sessions)
      .filter(([, session]) => session.done)
      .map(([name]) => name)
      .join(',');
    return JSON.stringify([phase, logs, snapshot.findings, done, snapshot.slicesJoined ?? false]);
  }

  async #runPhase(actor: Actor, phase: LoopPhase): Promise<EngineResult | undefined> {
    const session = this.#control.snapshot.sessions[actor]?.sessionId;
    const own = (prompt: string, resume: boolean): LaunchStep<Tracing> => ({
      owner: actor,
      noteActor: actor,
      role: TURN_ROLE.actor,
      step: phase,
      cwd: '',
      prompt,
      ...(resume && session ? { resumeSession: session } : {}),
    });
    if (phase === STEP_PHASE.work) {
      const prompt = await this.#actorPrompt(actor, WORK_ASK);
      const context = await this.#turnContext(actor);
      return this.#outcome(actor, await this.#launch(own(`${prompt}${context}`, false)));
    }
    if (phase === STEP_PHASE.slices) return this.#slicesOutside ? SLICES_DUE : this.#slices(actor);
    if (phase === STEP_PHASE.boundary) return this.#boundaryCritics(actor);
    if (phase === STEP_PHASE.control) return this.#joinSlices(actor, session);
    if (phase === STEP_PHASE.critic) return new SecondOpinion(this.#criticOpinion(actor)).opinion();
    if (phase === STEP_PHASE.settle) {
      const findings = this.#findingsOf(actor) ?? '';
      const outcome = await this.#launch(
        own(
          await this.#actorPrompt(actor, settleAsk(findings)),
          true,
        ),
      );
      if (outcome.kind === 'ended') await this.#dropFindings(actor);
      return this.#outcome(actor, outcome);
    }
    if (phase === STEP_PHASE.clarify) return this.#outcome(actor, await this.#launch(own(await this.#actorPrompt(actor, CLARIFY_ASK), true)));
    return this.#outcome(
      actor,
      await this.#launch(own(await this.#actorPrompt(actor, FEEDBACK_ASK), true)),
    );
  }

  #criticOpinion(actor: Actor): OpinionParts<LaunchEnd, EngineResult | undefined> {
    return {
      due: async () => {
        const guarded = await this.#guard(actor, () => checkLoop(this.#control.own, actor, actor === ACTOR.developer ? 'rounds' : 'critics'));
        return guarded === 'passed' ? ONWARD : { kind: 'ended', end: guarded };
      },
      asked: async () => {
        const level = criticLevel(actor, await this.#control.record.noteText(actor));
        return this.#launch({
          owner: criticOwner(actor),
          noteActor: actor,
          role: TURN_ROLE.critic,
          step: LAUNCH_STEP.critique,
          cwd: '',
          prompt: await this.#prompt(criticAsk(level, actor)),
        });
      },
      findings: endedText,
      keep: async (findings) => {
        this.#control.apply({ kind: 'entry-set', field: 'findings', key: actor, entry: findings });
        await this.#control.save();
        return undefined;
      },
      unheard: (outcome) => this.#outcome(actor, outcome),
    };
  }

  #boundaryOpinion(actor: Actor, critic: BoundaryCritic): OpinionParts<LaunchEnd, BranchEnd<EngineResult | undefined>> {
    const owner = boundaryOwner(critic);
    return {
      due: async () => {
        await this.#control.own.noteLog(actor, boundaryStartedLine(critic.name));
        return ONWARD;
      },
      asked: async () =>
        this.#launch({
          owner,
          noteActor: actor,
          role: TURN_ROLE.critic,
          step: LAUNCH_STEP.critique,
          cwd: '',
          prompt: await this.#prompt(boundaryAsk(actor, critic.task)),
        }),
      findings: endedText,
      keep: async (findings) => {
        await this.#keepFindings(owner, actor, findings);
        if (!dueBoundaryCritics(actor, await this.#control.record.noteText(actor)).includes(critic)) return ONWARD;
        await this.#control.suspend(actor, { stop: STOP.blocks, detail: boundaryUnendedText(critic.name) });
        return { kind: 'ended', end: await this.#finishSuspend() };
      },
      unheard: async (outcome) => ({ kind: 'ended', end: await this.#outcome(actor, outcome) }),
    };
  }

  async #keepFindings(owner: string, actor: string, text: string): Promise<void> {
    const critic = BOUNDARY_CRITICS.find((boundary) => boundaryOwner(boundary) === owner);
    if (!critic) {
      this.#control.apply({ kind: 'entry-set', field: 'findings', key: actor, entry: text });
      await this.#control.save();
      return;
    }
    this.#control.apply({ kind: 'entry-set', field: 'findings', key: owner, entry: text });
    await this.#control.save();
    await this.#control.own.noteLog(actor, boundaryEndedLine(critic.name));
  }

  async #boundaryCritics(actor: Actor): Promise<EngineResult | undefined> {
    const note = await this.#control.record.noteText(actor);
    for (const critic of dueBoundaryCritics(actor, note)) {
      const opinion = await new SecondOpinion(this.#boundaryOpinion(actor, critic)).opinion();
      if (opinion.kind === 'ended') return opinion.end;
    }
    return undefined;
  }

  async #outcome(actor: string, outcome: LaunchEnd): Promise<EngineResult | undefined> {
    if (outcome.kind === 'ended') return this.#control.suspended() ? this.#finishSuspend() : undefined;
    if (outcome.kind === 'suspended') return this.#finishSuspend();
    return this.#fail(actor, actorFailedText(actor, this.#shownCut(outcome.reason, 200)));
  }

  async #sliceLead(actor: Actor): Promise<SliceLead> {
    const specText = await this.#deps.specText();
    const slices = planSlices(specText);
    const note = await this.#control.record.noteText(actor);
    let count = ownerAgentCount(specText, note);
    if (slices.length > MAX_SLICES_AT_ONCE && count === undefined) {
      if (!sinceLastEntry(note).some(runCountStop)) {
        return { kind: 'result', result: await this.#heldGate('agent-count-held', actor, { stop: STOP.agentsOver5, detail: slicesWithoutCount(slices.length) }) };
      }
      const asked = await this.#askAgentCount(slices.length);
      if (asked) return { kind: 'result', result: asked };
      count = ownerAgentCount(specText, await this.#control.record.noteText(actor));
    }
    const sessions = this.#control.snapshot.sessions;
    return { kind: 'slices', slices: slices.filter((slice) => !sessions[slice.name]?.done), concurrency: count ?? MAX_SLICES_AT_ONCE };
  }

  #notStarted(slice: PlannedSlice): SliceRun | undefined {
    if (this.#control.suspended()) return { slice: slice.name, kind: 'suspended' };
    const stop = this.#sliceStop;
    if (stop) return { slice: slice.name, kind: stop.kind, reason: laneNotStartedText(stop.slice, stop.kind) };
    return undefined;
  }

  async runSlice(slice: PlannedSlice, tracingContext?: Tracing): Promise<SliceRun> {
    const notStarted = this.#notStarted(slice);
    if (notStarted) return notStarted;
    const actor = ACTOR.developer;
    const worktree = this.#control.snapshot.sessions[slice.name]?.worktree ?? (await this.#deps.worktrees.ensure(slice.name));
    const known = this.#control.snapshot.sessions[slice.name]?.sessionId;
    this.#control.apply({ kind: 'entry-set', field: 'sessions', key: slice.name, entry: { role: TURN_ROLE.slice, noteActor: actor, sessionId: known ?? '', worktree } });
    const back = this.#control.snapshot.findings[slice.name];
    const instruction = back
      ? laneBackAsk(back)
      : known
        ? SLICE_RESUMED_ASK
        : laneAsk(slice.name, slice.title ?? '', worktree);
    const outcome = await this.#launch({
      owner: slice.name,
      noteActor: actor,
      role: TURN_ROLE.slice,
      step: LAUNCH_STEP.slice,
      cwd: worktree,
      prompt: known ? instruction : await this.#prompt(instruction, worktree),
      ...(known ? { resumeSession: known } : {}),
      ...(tracingContext ? { tracingContext } : {}),
    });
    if (outcome.kind === 'ended') {
      this.#control.signs.finished(slice.name);
      this.#control.apply({ kind: 'entry-changed', field: 'sessions', key: slice.name, changes: { done: true } });
      this.#control.apply({ kind: 'entry-dropped', field: 'findings', key: slice.name });
      this.#control.apply({ kind: 'fields-set', fields: { slicesJoined: false } });
    }
    await this.#control.save();
    const run: SliceRun = { slice: slice.name, kind: outcome.kind, ...(outcome.kind === 'failed' ? { reason: outcome.reason } : {}) };
    if (run.kind !== 'ended') this.#sliceStop ??= run;
    return run;
  }

  async #slicesSettled(actor: Actor, runs: readonly SliceRun[]): Promise<EngineResult | undefined> {
    if (this.#control.suspended()) return this.#finishSuspend();
    const failed = runs.find((run) => run.kind === 'failed');
    if (failed) return this.#fail(actor, laneFailedText(failed.slice, this.#shownCut(failed.reason ?? '', 160)));
    return undefined;
  }

  async #slices(actor: Actor): Promise<EngineResult | undefined> {
    return new ParallelSteps(this.#sliceBranches(actor)).steps();
  }

  #sliceBranches(actor: Actor): StepBranches<PlannedSlice, SliceRun, EngineResult | undefined> {
    return {
      lead: async () => {
        const lead = await this.#sliceLead(actor);
        if (lead.kind === 'result') return { kind: 'ended', end: lead.result };
        this.#sliceStop = undefined;
        return { kind: 'branches', items: lead.slices.slice(0, lead.concurrency), concurrency: lead.concurrency };
      },
      branch: (slice) => this.runSlice(slice),
      join: (runs) => this.#slicesSettled(actor, runs),
    };
  }

  async developerLead(): Promise<DeveloperLead> {
    for (;;) {
      this.#slicesOutside = true;
      let result: EngineResult;
      try {
        result = await this.runUntil(ACTOR.developer);
      } finally {
        this.#slicesOutside = false;
      }
      if (result !== SLICES_DUE) return { kind: 'result', result };
      const lead = await this.#sliceLead(ACTOR.developer);
      this.#sliceStop = undefined;
      if (lead.kind === 'slices') return lead;
      if (lead.result) return { kind: 'result', result: lead.result };
    }
  }

  async developerJoin(runs: SliceRun[]): Promise<EngineResult | undefined> {
    const settled = await this.#slicesSettled(ACTOR.developer, runs);
    if (settled) return settled;
    if ((await this.#phase(ACTOR.developer)) !== STEP_PHASE.control) return undefined;
    const session = this.#control.snapshot.sessions.developer?.sessionId;
    const joined = await this.#inPhaseSpan(ACTOR.developer, STEP_PHASE.control, () => this.#joinSlices(ACTOR.developer, session));
    return joined?.status === 'continue' ? undefined : joined;
  }

  async #joinSlices(actor: Actor, session: string | undefined): Promise<EngineResult | undefined> {
    const slices = planSlices(await this.#deps.specText());
    const sessions = this.#control.snapshot.sessions;
    const instruction = joinAsk(slices.map((planned) => ({ name: planned.name, worktree: sessions[planned.name]?.worktree ?? '' })));
    const outcome = await this.#launch({
      owner: actor,
      noteActor: actor,
      role: TURN_ROLE.actor,
      step: LAUNCH_STEP.control,
      cwd: '',
      prompt: session ? instruction : await this.#prompt(instruction),
      ...(session ? { resumeSession: session } : {}),
    });
    if (outcome.kind !== 'ended') return this.#outcome(actor, outcome);
    const back = slicesBack(outcome.text);
    for (const entry of back) {
      this.#control.apply({ kind: 'entry-changed', field: 'sessions', key: entry.slice, changes: { done: false } });
      this.#control.apply({ kind: 'entry-set', field: 'findings', key: entry.slice, entry: entry.what });
    }
    if (back.length > 0) {
      await this.#control.save();
      return undefined;
    }
    this.#control.apply({ kind: 'fields-set', fields: { slicesJoined: true } });
    await this.#control.save();
    const cleanup = await this.#deps.worktrees.removeJoined(slices.map((slice) => slice.name));
    for (const line of keptSliceLines(cleanup)) await this.#control.own.noteLog(actor, line);
    return undefined;
  }

  async #handOn(actor: Actor): Promise<EngineResult | undefined> {
    const note = await this.#control.record.noteText(actor);
    const first = feedbackFirstLine(note);
    const own = this.#control.own;
    if (actor === ACTOR.developer && first.startsWith(NOT_A_FIX)) return this.#handedOn(actor, () => this.#enter(ACTOR.architect, first));
    if (actor === ACTOR.qa && FIX_ROW.test(await this.#deps.specText())) return this.#handedOn(actor, () => this.#enter(ACTOR.developer, QA_RED_LINE));
    const question = actor === ACTOR.analyst && first.startsWith(QUESTION_ANSWERED);
    if (question || actor === ACTOR.qa) {
      const { reviewsAtEnd } = this.#control.answerPolicy.traits;
      if (!reviewsAtEnd && this.#control.snapshot.auto) {
        const left = await this.#leaveAgentAnswers();
        if (left.kind === 'moved') return left.result;
      }
      if (reviewsAtEnd && !hasLine(sinceLastEntry(note), FINAL_REVIEW_ACCEPTED)) {
        if (hasLine(sinceLastEntry(note), BODY_WRITTEN)) return this.#finalReview(actor);
        return this.#heldGate('final-review-held', actor, { stop: STOP.finalReview, detail: noFinalReview(actor) });
      }
      const paused = await this.#settlePausedRows(actor);
      if (paused) return paused;
    }
    this.#control.signs.finished(actor);
    if (question) {
      await own.bump('done', 'doing', first.slice(QUESTION_ANSWERED.length).trim());
      return undefined;
    }
    const after = actorAfter(actor);
    if (after === CLOSING_STEP.close) {
      await own.bump('done', 'doing', doneLine(actor, first));
      return undefined;
    }
    return this.#enter(after, doneLine(actor, first));
  }

  #handedOn(actor: Actor, next: () => Promise<EngineResult | undefined>): Promise<EngineResult | undefined> {
    this.#control.signs.finished(actor);
    return next();
  }

  async #close(): Promise<EngineResult | undefined> {
    return this.#closeItems(CLOSING_STEP.close);
  }

  async #postmortem(): Promise<EngineResult | undefined> {
    return this.#closeItems(CLOSING_STEP.postmortem);
  }

  async #turnContext(actor: Actor): Promise<string> {
    const attachments = this.#control.checkedPlan()?.context[loopBranchName(actor, LOOP_BRANCH.work)] ?? [];
    if (attachments.length === 0) return '';
    const { place } = this.#control.record.actionPlace();
    const parts = await stepContext(attachments, this.#control.keyedParts.contextSources, place, 'turn-start');
    if (parts.length === 0) return '';
    this.#control.contextRead(place.subjectKey, actor, parts.map((part) => part.origin));
    return `\n\n${contextText(parts)}`;
  }

  #actionItemParts(): ActionItemParts {
    const { ports, place } = this.#control.record.actionPlace();
    const made = Object.entries(this.#control.keyedParts.postActions).map(([key, make]) => [key, make(ports)] as const);
    return {
      actions: Object.fromEntries(made),
      place: async () => place,
      answer: (action) => this.#archiveAnswer(action),
      report: (key, report, facts) => this.#actionReported(key, report, facts),
    };
  }

  async #actionReported(key: string, report: ActionReport, facts: SequenceFacts): Promise<void> {
    const closing = await this.#closingActor();
    const today = this.#control.today();
    const chosen = key === SPEC_KIT.archive ? facts[ARCHIVE_FACT.chosen] : undefined;
    if (typeof chosen === 'boolean') await this.#control.own.noteLog(closing, archiveDecisionLine(chosen, chosenArchivePlace(facts), today));
    if (report.kind !== 'skipped') await this.#control.own.noteLog(closing, actionReportLine(key, report));
    else if (chosen === true) await this.#control.own.noteLog(closing, archiveSkippedLine(report.reason, today));
  }

  async #archiveAnswer(action: ActionAttachment): Promise<SequenceFacts> {
    if (action.when !== ARCHIVE_FACT.chosen) return action.when === undefined ? {} : { [action.when]: false };
    const { place } = this.#control.record.actionPlace();
    const kit = { key: SPEC_KIT.source, options: { folder: SPEC_KIT.folder }, steps: [], moment: 'turn-start' as const };
    if ((await stepContext([kit], this.#control.keyedParts.contextSources, place, 'turn-start')).length === 0) return {};
    const asked = await this.#control.promptQueue.askQuestions({ owner: await this.#closingActor(), sessionId: '' }, [ARCHIVE_QUESTION]);
    const chosen = asked.kind === 'answered' && asked.answers[0]?.key === ARCHIVE_YES;
    return chosen ? { [ARCHIVE_FACT.chosen]: true, [ARCHIVE_FACT.place]: SPEC_KIT.archivePlace } : { [ARCHIVE_FACT.chosen]: false };
  }

  async #closeItems(step: keyof typeof CLOSE_STEP_ITEMS): Promise<EngineResult | undefined> {
    const stopped: { result?: EngineResult | undefined } = {};
    const [first, last] = CLOSE_STEP_ITEMS[step];
    const entries = this.#control.checkedPlan()?.sequences[CLOSE_SEQUENCE] ?? [];
    const attached = entries.some((entry) => entry.kind === 'action');
    const saga = closeSaga(this.#closeWork(stopped), (items) => (attached ? withActionItems(items, entries, this.#actionItemParts()) : items));
    const outcome = await saga.items(first, last, this.#sequenceRecord());
    if (outcome.kind === 'stopped') return stopped.result;
    if (outcome.kind === 'refused') return this.#fail('done', `${outcome.item}: ${outcome.reason}`);
    this.#control.apply({ kind: 'fields-set', fields: { postmortem: step === CLOSING_STEP.close ? 'none' : 'done' } });
    await this.#control.save();
    this.#control.signs.finished(step);
    return undefined;
  }

  #sequenceRecord(): SequenceRecord {
    return {
      progress: (sequence) => this.#control.snapshot.sequences?.[sequence] ?? NO_PROGRESS,
      apply: async (event) => {
        this.#control.apply(event);
        await this.#control.save();
      },
    };
  }

  #closeWork(stopped: { result?: EngineResult | undefined }): CloseWork {
    const own = this.#control.own;
    const stop = (result: EngineResult | undefined): never => {
      stopped.result = result;
      throw new ItemStopped();
    };
    return {
      opensPullRequest: this.#control.answerPolicy.traits.opensPullRequest,
      closeTurn: async () => {
        const closing = await this.#closingActor();
        const outcome = await this.#launch({
          owner: LAUNCH_STEP.close,
          noteActor: closing,
          role: TURN_ROLE.close,
          step: LAUNCH_STEP.close,
          cwd: '',
          prompt: await this.#prompt(CLOSE_ASK),
        });
        if (outcome.kind !== 'ended' || this.#control.suspended()) return stop(await this.#outcome(closing, outcome));
        return firstLine(this.#control.redactor.redact(outcome.text));
      },
      closeSpec: (closedLine) => own.bump('done', 'done', `closed: ${closedLine}`),
      specClosed: async () => (await this.#control.record.spec()).status === 'done',
      moveCardDone: () => own.moveCard('Done'),
      deleteSummary: () => own.deleteSummary(),
      postmortem: async () => {
        const result = await this.#postmortemTurn();
        if (result !== 'ended') stop(result);
      },
      postmortemEnded: async () => this.#control.snapshot.postmortem === 'ended' || this.#control.snapshot.postmortem === 'done',
      commitSpec: async () => {
        const refused = await own.commitClosedSpec();
        if (!refused) return;
        await this.#control.suspend(await this.#closingActor(), { stop: STOP.closeStopped, detail: closeCommitFailedText(refused) });
        stop(await this.#finishSuspend());
      },
      pullRequest: async () => own.noteLog(await this.#closingActor(), await own.pullRequest()),
      closeWorktree: async () => {
        const worktree = await own.closeWorktree();
        if (worktree) await own.noteLog(await this.#closingActor(), worktree);
      },
    };
  }

  async #postmortemTurn(): Promise<'ended' | EngineResult | undefined> {
    const own = this.#control.own;
    if (this.#control.snapshot.postmortem === 'entry') return this.#postmortemActions();
    const outcome = await this.#launch({
      owner: 'postmortem',
      noteActor: await this.#closingActor(),
      role: TURN_ROLE.postmortem,
      step: CLOSING_STEP.postmortem,
      cwd: await this.#control.record.postmortemCwd(),
      prompt: await this.#prompt(POSTMORTEM_ASK),
    });
    if (outcome.kind === 'failed') return this.#fail('done', postmortemFailedText(this.#shownCut(outcome.reason, 200)));
    if (outcome.kind === 'suspended') {
      const entry = outcome.suspension.stop === STOP.postmortemActions ? this.#control.snapshot.postmortemEntry : undefined;
      if (entry) {
        await own.appendPostmortem(entry);
        this.#control.apply({ kind: 'fields-set', fields: { postmortem: 'entry' } });
        await this.#control.save();
      }
      return this.#finishSuspend();
    }
    if (outcome.text.trim() !== '') await own.appendPostmortem(outcome.text);
    return this.#postmortemEnded();
  }

  async #postmortemActions(): Promise<'ended' | EngineResult | undefined> {
    const snapshot = this.#control.snapshot;
    const actions = (snapshot.postmortemEntry ?? '')
      .split('\n')
      .map((line) => POSTMORTEM_ACTION.exec(line.trim()))
      .filter((match): match is RegExpExecArray => match !== null);
    const session = snapshot.sessions.postmortem?.sessionId ?? '';
    return new HumanGate<readonly ChosenAnswer[], 'ended' | EngineResult | undefined>('postmortem-actions', {
      ask: () => this.#answered({ owner: 'postmortem', sessionId: session }, postmortemActionQuestions(actions)),
      hold: async () => this.#control.suspend(await this.#closingActor(), { stop: STOP.postmortemActions, detail: actionsWaitingText(actions.length) }),
      held: () => this.#finishSuspend(),
      passed: (answers) => this.#actionsAnswered(session, answers),
    }).pass();
  }

  async #actionsAnswered(session: string, asked: readonly ChosenAnswer[]): Promise<'ended' | EngineResult | undefined> {
    const answers = asked.map((answer) => `${answer.id}: ${answer.key} "${answer.words}"`).join('\n');
    const outcome = await this.#launch({
      owner: 'postmortem',
      noteActor: await this.#closingActor(),
      role: TURN_ROLE.postmortem,
      step: CLOSING_STEP.postmortem,
      cwd: await this.#control.record.postmortemCwd(),
      prompt: actionsAnsweredAsk(answers),
      ...(session ? { resumeSession: session } : {}),
    });
    if (outcome.kind !== 'ended') return this.#outcome('done', outcome);
    for (const tick of actionTicks(asked, outcome.text)) {
      await this.#control.own.tickPostmortemAction(tick.action, tick.outcome);
    }
    return this.#postmortemEnded();
  }

  async #postmortemEnded(): Promise<'ended'> {
    this.#control.apply({ kind: 'fields-set', fields: { postmortem: 'ended' } });
    await this.#control.save();
    return 'ended';
  }

  async resume(acceptLines: boolean, options: { leavingAuto?: boolean } = {}): Promise<EngineResult | undefined> {
    const foreign = await this.checkForeign(acceptLines, true);
    if (foreign) return foreign;
    const snapshot = this.#control.snapshot;
    const stop = snapshot.stop;
    const detail = snapshot.stopDetail;
    const pending = [...snapshot.queue];
    this.#control.apply({ kind: 'fields-set', fields: { status: 'running', stop: undefined, stopDetail: undefined, queue: [], openQuestions: [] } });
    await this.#control.save();
    const facts = await this.#control.record.spec();
    if (stop && stop !== STOP.foreignLine && facts.status === 'blocked') {
      await this.#control.own.bump(facts.step, 'doing', resumedAfterLine(stop));
    }
    if (stop === STOP.permissionPrompt) return this.#reaskPermissions(pending);
    if (stop === STOP.ownerWords) return this.#reaskWords(pending);
    if (stop === STOP.clarify && detail === LEAVING_AUTO) return this.leaveAuto();
    if (stop === STOP.clarify) return this.#reaskQuestions(pending);
    if (stop === STOP.finalReview && options.leavingAuto) return undefined;
    const closing = await this.#closingActor();
    if (stop === STOP.finalReview && (await this.#reviewAccepted(closing))) return undefined;
    if (stop === STOP.finalReview && detail === noFinalReview(closing) && !(await this.#bodyWritten(closing))) return this.#finalReviewBody(closing);
    if (stop === STOP.finalReview) return this.#finalReview(closing);
    return undefined;
  }

  async #finalReviewBody(closing: ClosingActor): Promise<EngineResult | undefined> {
    const session = this.#control.snapshot.sessions[closing]?.sessionId;
    const outcome = await this.#launch({
      owner: closing,
      noteActor: closing,
      role: TURN_ROLE.actor,
      step: LAUNCH_STEP.finalReview,
      cwd: '',
      prompt: session ? FINAL_REVIEW_BODY_ASK : await this.#prompt(FINAL_REVIEW_BODY_ASK),
      ...(session ? { resumeSession: session } : {}),
    });
    return this.#outcome(closing, outcome);
  }

  async #reaskPermissions(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    for (const prompt of pending) {
      if (prompt.kind !== 'permission') continue;
      const gate = await new HumanGate<PermissionOutcome, BranchEnd<EngineResult | undefined>>('resumed-permission', {
        ask: async () => {
          const answer = await this.#control.queue.askPermission({ owner: prompt.owner, sessionId: prompt.sessionId }, shownPermission(prompt));
          return answer.kind === 'away' ? GATE_AWAY : { kind: 'answered', answer };
        },
        hold: () => this.#control.suspend(prompt.noteActor, { stop: STOP.permissionPrompt, detail: prompt.detail }),
        held: async () => ({ kind: 'ended', end: await this.#finishSuspend() }),
        passed: (answer) => this.#permissionAnswered(prompt, answer),
      }).pass();
      if (gate.kind === 'ended') return gate.end;
    }
    return undefined;
  }

  async #permissionAnswered(prompt: PermissionPrompt, answer: PermissionOutcome): Promise<BranchEnd<EngineResult | undefined>> {
    const allowed = answer.kind === 'allow';
    if (allowed) this.#control.grant(prompt.sessionId, prompt.inputHash);
    await this.#control.own.noteLog(prompt.noteActor, permissionAnsweredLine(allowed, prompt.inputHash));
    return this.#resumedEnd(prompt, await this.#resumeSession(prompt, allowed ? OWNER_ALLOWED : OWNER_DENIED));
  }

  async #resumedEnd(prompt: DeepReadonly<PendingPrompt>, outcome: LaunchEnd): Promise<BranchEnd<EngineResult | undefined>> {
    return outcome.kind === 'ended' ? ONWARD : { kind: 'ended', end: await this.#outcome(prompt.noteActor, outcome) };
  }

  async #reaskWords(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    for (const prompt of pending) {
      if (prompt.kind !== 'words') continue;
      const gate = await new HumanGate<string, BranchEnd<EngineResult | undefined>>('resumed-words', {
        ask: async () => {
          const asked = await this.#control.askWords({ owner: prompt.owner, sessionId: prompt.sessionId }, prompt.noteActor);
          return asked.kind === 'away' ? GATE_AWAY : { kind: 'answered', answer: asked.words };
        },
        hold: () => this.#control.suspend(prompt.noteActor, { stop: STOP.ownerWords, detail: OWNER_WORDS_DETAIL }),
        held: async () => ({ kind: 'ended', end: await this.#finishSuspend() }),
        passed: async (words) => this.#resumedEnd(prompt, await this.#resumeSession(prompt, await this.#prompt(interruptedInstruction(words)))),
      }).pass();
      if (gate.kind === 'ended') return gate.end;
    }
    return undefined;
  }

  async #resumeSession(prompt: DeepReadonly<PendingPrompt>, text: string): Promise<LaunchEnd> {
    const role = (this.#control.snapshot.sessions[prompt.owner]?.role as TurnRole | undefined) ?? TURN_ROLE.actor;
    const outcome = await this.#launch({
      owner: prompt.owner,
      noteActor: prompt.noteActor,
      role,
      step: 'resume',
      cwd: this.#control.snapshot.sessions[prompt.owner]?.worktree ?? (role === TURN_ROLE.postmortem ? await this.#control.record.postmortemCwd() : ''),
      prompt: text,
      resumeSession: prompt.sessionId,
    });
    const record = this.#control.snapshot.sessions[prompt.owner];
    if (outcome.kind === 'ended' && record?.role === TURN_ROLE.slice) this.#control.apply({ kind: 'entry-changed', field: 'sessions', key: prompt.owner, changes: { done: true } });
    if (outcome.kind === 'ended' && record?.role === TURN_ROLE.critic) await this.#keepFindings(prompt.owner, prompt.noteActor, outcome.text);
    await this.#control.save();
    return outcome;
  }

  async #reaskQuestions(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    for (const prompt of pending) {
      if (prompt.kind !== 'question') continue;
      const questions = prompt.questions.map((question) => ({ ...question, options: [...question.options] }));
      const asked = await this.#control.askOwner({ owner: prompt.owner, sessionId: prompt.sessionId }, prompt.noteActor, questions);
      if (asked.kind === 'away') return this.#finishSuspend();
      this.#control.apply({ kind: 'entry-changed', field: 'sessions', key: prompt.owner, changes: { sessionId: '' } });
    }
    await this.#control.save();
    return undefined;
  }

  async #bodyWritten(closing: ClosingActor): Promise<boolean> {
    return hasLine(sinceLastEntry(await this.#control.record.noteText(closing)), BODY_WRITTEN);
  }

  #askAgentCount(total: number): Promise<EngineResult | undefined> {
    return new HumanGate<{ readonly count: number; readonly words: string }, EngineResult | undefined>('agent-count', {
      ask: async () => {
        const asked = await this.#control.promptQueue.askQuestions({ owner: ACTOR.developer, sessionId: '' }, [agentCountQuestion(total, MAX_SLICES_AT_ONCE)]);
        const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
        const count = agentCountOf(answer, total, MAX_SLICES_AT_ONCE);
        return answer === undefined || count <= 0 ? GATE_AWAY : { kind: 'answered', answer: { count, words: answer.words } };
      },
      hold: () => this.#control.suspend(ACTOR.developer, { stop: STOP.agentsOver5, detail: slicesWithoutCount(total) }),
      held: () => this.#finishSuspend(),
      passed: async ({ count, words }) => {
        await this.#control.own.sectionLine(ACTOR.developer, CLARIFY_SECTION, runAnswerLine(count, words, this.#control.today()));
        return undefined;
      },
    }).pass();
  }

  async #reviewAccepted(closing: ClosingActor): Promise<boolean> {
    return hasLine(sinceLastEntry(await this.#control.record.noteText(closing)), FINAL_REVIEW_ACCEPTED);
  }

  async #atFinalReview(): Promise<boolean> {
    const closing = await this.#closingActor();
    if ((await this.#control.record.spec()).step !== closing) return false;
    const note = await this.#control.record.noteText(closing);
    return finished(note) && !hasLine(sinceLastEntry(note), FINAL_REVIEW_ACCEPTED);
  }

  async #reviewerUnfinished(closing: ClosingActor): Promise<EngineResult | undefined> {
    if (finished(await this.#control.record.noteText(closing))) return undefined;
    const detail = reviewerUnfinished(closing);
    await this.#control.suspend(closing, { stop: STOP.blocks, detail });
    return (await this.#finishSuspend()) ?? { status: 'suspended', stop: STOP.blocks, detail };
  }

  async #acceptFinalReview(closing: ClosingActor, words: string): Promise<EngineResult | undefined> {
    const unfinished = await this.#reviewerUnfinished(closing);
    if (unfinished) return unfinished;
    await this.#control.own.noteLog(closing, `${FINAL_REVIEW_ACCEPTED}: ${words}`);
    return this.#handOn(closing);
  }

  async #finalReview(closing: ClosingActor): Promise<EngineResult | undefined> {
    const unfinished = await this.#reviewerUnfinished(closing);
    if (unfinished) return unfinished;
    const withNotes: Actor[] = [];
    for (const actor of ACTORS) if ((await this.#control.record.noteText(actor)) !== undefined) withNotes.push(actor);
    return new HumanGate<readonly ChosenAnswer[], EngineResult | undefined>('final-review', {
      ask: () => this.#answered({ owner: closing, sessionId: '' }, [finalReviewQuestion(withNotes)]),
      hold: () => this.#control.suspend(closing, { stop: STOP.finalReview, detail: FINAL_REVIEW_WAITS_ON_OWNER }),
      held: () => this.#finishSuspend(),
      passed: (answers) => this.#finalReviewAnswered(closing, answers[0]),
    }).pass();
  }

  async #finalReviewAnswered(closing: ClosingActor, answer: ChosenAnswer | undefined): Promise<EngineResult | undefined> {
    if (!answer || answer.key === 'accept') return this.#acceptFinalReview(closing, answer?.words ?? '');
    if (!isActor(answer.key)) return undefined;
    await this.#control.own.sectionLine(answer.key, CLARIFY_SECTION, `final review: ${answer.words}`);
    return this.#enter(answer.key, `final review: ${answer.words}`);
  }

  async #settlePausedRows(closing: ClosingActor): Promise<EngineResult | undefined> {
    const rows = pausedRows(await this.#deps.specText());
    if (rows.length === 0) return undefined;
    return new HumanGate<readonly ChosenAnswer[], EngineResult | undefined>('paused-rows', {
      ask: () => this.#answered({ owner: closing, sessionId: '' }, pausedRowQuestions(rows)),
      hold: () => this.#control.suspend(closing, { stop: STOP.finalReview, detail: pausedRowsWaitingText(rows.length) }),
      held: () => this.#finishSuspend(),
      passed: (answers) => this.#pausedRowsAnswered(rows, answers),
    }).pass();
  }

  async #pausedRowsAnswered(rows: readonly PausedRow[], answers: readonly ChosenAnswer[]): Promise<EngineResult | undefined> {
    const date = this.#control.today();
    await this.#control.own.writeRowResults(
      rows.map((row, index) => {
        const answer = answers[index];
        const words = answer?.words ?? '';
        return { line: row.line, result: answer?.key === 'skip' ? rowSkippedText(words, date) : rowShownText(words, date) };
      }),
    );
    return undefined;
  }

  async leaveAuto(): Promise<EngineResult | undefined> {
    const left = await this.#leaveAgentAnswers();
    return left.kind === 'moved' ? left.result : undefined;
  }

  async #leaveAgentAnswers(): Promise<LeftAgentAnswers> {
    const reviewed = this.#control.answerPolicy.traits.reviewsAtEnd;
    const answers = (await this.#control.record.autoAnswers()).split('\n').filter((line) => line.trim() !== '');
    if (answers.length > 0) {
      return new HumanGate<readonly ChosenAnswer[], LeftAgentAnswers>('leaving-auto', {
        ask: () => this.#answered({ owner: RUN_OWNER, sessionId: '' }, autoAnswerQuestions(answers)),
        hold: async () => this.#control.suspend(await runNote(this.#control.record, this.#control.snapshot.actor), { stop: STOP.clarify, detail: LEAVING_AUTO }),
        held: async () => ({ kind: 'moved', result: await this.#finishSuspend() }),
        passed: async (asked) => this.#agentAnswersLeft(reviewed, await this.#autoAnswersChosen(answers, asked)),
      }).pass();
    }
    return this.#agentAnswersLeft(reviewed, []);
  }

  async #autoAnswersChosen(answers: readonly string[], asked: readonly ChosenAnswer[]): Promise<ChangedAnswer[]> {
    const changed: ChangedAnswer[] = [];
    for (const [index, answer] of asked.entries()) {
      const actor = (answers[index] ?? '').split(':')[0] ?? '';
      if (!isActor(actor)) continue;
      await this.#control.own.sectionLine(actor, CLARIFY_SECTION, `leaving auto: ${answer.key}. "${answer.words}"`);
      if (answer.key === 'change') changed.push({ actor, words: answer.words });
    }
    return changed;
  }

  async #agentAnswersLeft(reviewed: boolean, changed: readonly ChangedAnswer[]): Promise<LeftAgentAnswers> {
    await this.#control.own.setAuto(false, this.#control.snapshot.autonomy);
    this.#control.apply({ kind: 'fields-set', fields: { auto: false } });
    await this.#control.save();
    if ((await this.#control.record.spec()).step === 'done') {
      const actors = changed.map((change) => change.actor).join(', ') || 'none changed';
      await this.#control.own.noteLog(await this.#closingActor(), closedLeavingAutoLine(actors));
      return STAYED;
    }
    const earliest = ACTORS.flatMap((actor) => changed.filter((change) => change.actor === actor))[0];
    if (earliest) return { kind: 'moved', result: await this.#enter(earliest.actor, ownerWordsLine(earliest.words)) };
    if (reviewed && (await this.#atFinalReview())) return { kind: 'moved', result: await this.#acceptFinalReview(await this.#closingActor(), 'leaving auto') };
    return STAYED;
  }

  async suspensionFrom(suspension: Suspension): Promise<void> {
    await this.#control.suspend(await runNote(this.#control.record, this.#control.snapshot.actor), suspension);
  }

  isActorStop(name: string): boolean {
    return isActorCalledStop(name);
  }
}
