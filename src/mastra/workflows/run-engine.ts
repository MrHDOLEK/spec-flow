import { SpanType } from '@mastra/core/observability';
import type { ActorOutcome, ActorRole, ActorStep, LaunchRun, RunObservation } from '../../actor-launch/actor-launch.ts';
import { actorAfter, nextActor, orderIndex, type RunStep } from '../../flow-order/actor-order.ts';
import { type Actor, ACTORS, FINAL_REVIEW_WAITS, finished, isActor, lineText, LOG_LINE, logLines, pausedRows } from '../../processes/spec-flow/values/index.ts';
import { bumpActor, checkLoop, extendLimit, type GuardResult } from '../../loop-limits/limit-guard.ts';
import type { LimitKind } from '../../loop-limits/loop-limits.ts';
import { POSTMORTEM_ACTION } from '../../processes/spec-flow/api/index.ts';
import { stepMessage } from '../../actor-prompts/step-message.ts';
import { OWNER_DENIED } from '../../owner-prompts/permission-reply.ts';
import { isActorCalledStop, type Suspension } from '../../run-stops/named-stops.ts';
import { ownerAgentCount, runAnswerLine, runCountStop, slicesWithoutCount } from './agent-count.ts';
import { keptSliceLines, MAX_SLICES_AT_ONCE, type PlannedSlice, planSlices, slicesBack, type SliceWorktrees } from './developer-slices.ts';
import { actionTicks } from './postmortem-ticks.ts';
import { countsOf, foreignLines, foreignMessage, acceptedCounts, type NoteLogs } from './foreign-lines.ts';
import { SPEC_LOG } from './flow-record-port.ts';
import type { BoardColumn, SpecFacts } from '../../processes/spec-flow/values/index.ts';
import { questionBlocks } from '../../owner-prompts/owner-words.ts';
import type { RunControl } from './run-control.ts';
import { feedbackFirstLine, feedbackLines } from './note-feedback.ts';
import { closingActor, QUESTION_ANSWERED, runNote, type ClosingActor } from './run-note.ts';
import { liveAskRoundOpen, ownerAnswerStop } from './live-ask-round.ts';
import type { PendingPrompt } from './run-store.ts';
import type { PromptOwner } from '../../owner-prompts/prompt-queue.ts';
import {
  type ActionAttachment,
  type ActionReport,
  type CallVerdict,
  type ChosenAnswer,
  type ContextLimitEnd,
  type DeepReadonly,
  ENGINE_PATH,
  type LaunchLevel,
  NO_PROGRESS,
  type PermissionOutcome,
  type SequenceFacts,
  type ShownPermission,
  type ShownQuestion,
  type TurnEnd,
  type WordsOutcome,
} from '../../core/process-engine/values/index.ts';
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
} from '../../core/process-engine/operators/index.ts';
import { CLOSE_STEP_ITEMS, type CloseWork, closeSaga } from '../../processes/spec-flow/operators/index.ts';
import { ARCHIVE_FACT, ARCHIVE_QUESTION, ARCHIVE_YES, archiveDecisionLine, archiveSkippedLine, chosenArchivePlace, CLOSE_SEQUENCE, LOOP_BRANCH, loopBranchName, SPEC_KIT } from '../../processes/spec-flow/values/index.ts';
import { type ReachedLimit, reachedLimitOf, turnEndOf } from '../../actor-launch/outcome-turn-ends.ts';
import { LaunchedRunner } from '../../actor-launch/launched-runner.ts';
import { stepProfile } from '../../actor-profiles/launch-plan.ts';
import type { TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import { modeNamed } from '../../core/process-engine/rules/index.ts';
import { contextLimitLine, handOffQuestion } from '../../processes/spec-flow/values/index.ts';
import { freshSessionPrompt } from '../../processes/spec-flow/io/index.ts';
import { interruptedInstruction, OWNER_INTERRUPTED, OWNER_WORDS_DETAIL, resumedStep } from './owner-interrupt.ts';

export type EngineDeps = {
  control: RunControl;
  launch: (run: LaunchRun, step: ActorStep) => Promise<ActorOutcome>;
  worktrees: SliceWorktrees;
  specText: () => Promise<string>;
};

export type EngineResult =
  | { status: 'success' }
  | { status: 'continue' }
  | { status: 'suspended'; stop: string; detail: string; message?: string }
  | { status: 'failed'; reason: string }
  | { status: 'refused'; message: string };

type Phase = 'work' | 'slices' | 'control' | 'critic' | 'clarify' | 'boundary' | 'settle' | 'feedback' | 'finished';

export type SliceRun = { slice: string; kind: LaunchEnd['kind']; reason?: string };

export type DeveloperLead =
  | { kind: 'result'; result: EngineResult }
  | { kind: 'slices'; slices: PlannedSlice[]; concurrency: number };

type SliceLead = { kind: 'result'; result: EngineResult | undefined } | Extract<DeveloperLead, { kind: 'slices' }>;

const SLICES_DUE: EngineResult = { status: 'continue' };

type NextStep = RunStep | 'done';

type RoutedStep = { next: RunStep; facts: SpecFacts };

type LoopPhase = Exclude<Phase, 'finished'>;

const NO_PROGRESS_LIMIT = 2;

type HandOffChoice = 'fresh' | 'go-on' | 'away';

type LaunchEnd = Exclude<ActorOutcome, { kind: 'interrupted' }>;

type PausedRow = ReturnType<typeof pausedRows>[number];

type HandOffEnd = Extract<ContextLimitEnd, { kind: 'hand-off' }>;

type PermissionPrompt = DeepReadonly<Extract<PendingPrompt, { kind: 'permission' }>>;

type AfterLimit = { kind: 'again'; step: ActorStep } | { kind: 'outcome'; outcome: LaunchEnd };

type TurnText = { sessionId: string; text: string };

type LeftAgentAnswers = { kind: 'moved'; result: EngineResult | undefined } | { kind: 'stayed' };

const STAYED: LeftAgentAnswers = { kind: 'stayed' };

type ChangedAnswer = { readonly actor: Actor; readonly words: string };

const HUNG_UP_REASON = 'the run hung up';

export const INTERRUPTED = 'interrupted';

const GO_ON_PROMPT = 'Go on with your step from where you stopped. The run raised your context limit to 95 % of the window.';

const ASKED_EACH: LaunchLevel = 'ask-each';

const LAUNCH_JUDGES_CALLS: CallVerdict = { kind: 'refuse', reason: 'the launch of this turn judges its own calls' };

const LAUNCH_WRITES_HAND_OFF = 'the launch of this turn writes its own hand-off';

function freshStep(step: ActorStep, prompt: string): ActorStep {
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

function criticAgain(step: ActorStep): ActorStep {
  const { resumeSession: _resumeSession, contextStart: _contextStart, ...again } = step;
  return again;
}

const CLARIFY_STOPPED = 'run suspended: clarify';
const LEAVING_AUTO = 'leaving auto';
const REENTRY_STOP = /^run suspended: loop-limit: loop limit: (\S+) reentries \((.*)\)$/;
const OWNER_ROUND_LIVE =
  ' The run stopped for an answer of the owner before, with reopened or agents-over-5. At this resume ask_owner asks the owner live, also with auto: ask that open question through ask_owner, and do not stop for it again.';
const BODY_WRITTEN = `run suspended: final-review: ${FINAL_REVIEW_WAITS}`;
const COLUMNS: Record<Actor, BoardColumn> = {
  analyst: 'Analyst',
  researcher: 'Researcher',
  architect: 'Architect',
  developer: 'Developer',
  qa: 'QA',
};
const CRITIC_LEVELS: Record<Actor, 'hard' | 'balanced' | 'none'> = {
  analyst: 'hard',
  researcher: 'hard',
  architect: 'hard',
  developer: 'balanced',
  qa: 'none',
};
const TITLES: Record<Actor, string> = {
  analyst: 'Analyst — why',
  researcher: 'Researcher — what',
  architect: 'Architect — how',
  developer: 'Developer',
  qa: 'QA',
};
const FINAL_REVIEW_ACCEPTED = 'final review accepted';
const FINAL_REVIEW_WAITS_ON_OWNER = 'the final review waits on the owner';
const OWNER_ALLOWED = 'The owner allowed the call you asked for. Make the same call again.';

export function noFinalReview(actor: ClosingActor): string {
  return `${actor} ended with auto on and no accepted final review: the owner answers the final review`;
}

export function reviewerUnfinished(actor: ClosingActor): string {
  return `the final review was accepted, but ${actor}'s note has no feedback written. ${actor} writes it at the resume`;
}

export const NO_FINAL_REVIEW = noFinalReview('qa');
export const QA_UNFINISHED = reviewerUnfinished('qa');

function sinceLastEntry(noteText: string | undefined): string[] {
  const texts = logLines(noteText).map(lineText);
  let start = 0;
  texts.forEach((text, index) => {
    if (text.startsWith('work started')) start = index;
  });
  return texts.slice(start);
}

function has(texts: string[], prefix: string): boolean {
  return texts.some((text) => text.startsWith(prefix));
}

function criticLevel(actor: Actor, noteText: string | undefined): 'hard' | 'balanced' | 'none' {
  const written = /^critic: (\w+)$/m.exec(noteText ?? '')?.[1];
  if (written === 'hard' || written === 'balanced' || written === 'none') return written;
  return CRITIC_LEVELS[actor];
}

const BOUNDARY_MOVED = 'boundary moved:';
const BOUNDARY_CRITIC_STARTED = 'boundary critic started';
const BOUNDARY_CRITIC_ENDED = 'boundary critic ended';
const FINAL_REVIEW_BODY_ASK =
  'The run found no accepted final review in your last entry. Write the final review body as your brief says, pass it to final_review, and end your step.';
const CLARIFY_ASK =
  'The run stopped at your clarify round, after your critic. Ask the open questions in your ## Clarify, each with **Answer:** —, through ask_owner. Then settle what is still open, log critique settled, write your ## Feedback and log feedback written. The run starts no new critic.';
const BOUNDARY_CRITICS = [
  { name: 'scale', task: "Add units at the Why's scale by the plan's steps, and count the files, the lines and the first limit that breaks." },
  { name: 'losing-option', task: 'Argue the strongest losing option.' },
] as const;

type BoundaryCritic = (typeof BOUNDARY_CRITICS)[number];

function boundaryOwner(critic: BoundaryCritic): string {
  return `architect-boundary-${critic.name}`;
}

function boundaryMoved(actor: Actor, noteText: string | undefined): boolean {
  return actor === 'architect' && feedbackLines(noteText).some((line) => line.startsWith(BOUNDARY_MOVED));
}

function dueBoundaryCritics(actor: Actor, noteText: string | undefined): BoundaryCritic[] {
  if (!boundaryMoved(actor, noteText)) return [];
  const texts = sinceLastEntry(noteText);
  return BOUNDARY_CRITICS.filter((critic) => !texts.includes(`${BOUNDARY_CRITIC_ENDED}: ${critic.name}`));
}

function startsCritique(text: string): boolean {
  return text.startsWith('critic started') || text.startsWith(BOUNDARY_CRITIC_STARTED) || text.startsWith(BOUNDARY_CRITIC_ENDED);
}

function findingsSettled(noteText: string | undefined): boolean {
  const texts = sinceLastEntry(noteText);
  return has(texts.slice(texts.findLastIndex(startsCritique) + 1), 'critique settled');
}

function reentryWaiting(actor: Actor, noteText: string | undefined): string | undefined {
  const decisive = logLines(noteText)
    .map(lineText)
    .filter((text) => text.startsWith('work started') || text.startsWith('limit ') || text.startsWith('run suspended'));
  const match = REENTRY_STOP.exec(decisive.at(-1) ?? '');
  return match?.[1] === actor ? match[2] : undefined;
}

function clarifyAfterCritic(texts: string[]): boolean {
  const critic = texts.findLastIndex((text) => text.startsWith('critic started'));
  return critic >= 0 && texts.slice(critic + 1).some((text) => text.startsWith(CLARIFY_STOPPED) || ownerAnswerStop(text));
}

function feedbackAfterBoundaryCritics(actor: Actor, noteText: string | undefined): boolean {
  if (!boundaryMoved(actor, noteText)) return true;
  const texts = sinceLastEntry(noteText);
  const lastCritic = texts.findLastIndex((text) => text.startsWith(BOUNDARY_CRITIC_STARTED));
  return lastCritic < 0 || has(texts.slice(lastCritic), 'feedback written');
}

function loopLimitQuestion(reason: string): ShownQuestion {
  return {
    id: 'loop-limit',
    text: `${reason}. What now?`,
    options: [
      { key: 'more', label: 'more attempts; type their number' },
      { key: 'accept', label: 'accept the problem; type your words' },
      { key: 'decision', label: 'another decision; type it' },
      { key: 'stop', label: 'stop here' },
    ],
    recommended: 'more',
  };
}

function agentCountQuestion(total: number): ShownQuestion {
  return {
    id: 'agents-over-5',
    text: `The plan names ${total} slices, one agent each, and the owner named no count. How many agents run at once?`,
    options: [
      { key: 'five', label: `${MAX_SLICES_AT_ONCE} at once, the rest after them` },
      { key: 'all', label: `all ${total} at once` },
      { key: 'count', label: 'another count; type it' },
    ],
    recommended: 'five',
  };
}

function agentCountOf(answer: ChosenAnswer | undefined, total: number): number {
  return answer?.key === 'five' ? MAX_SLICES_AT_ONCE : answer?.key === 'all' ? total : Number(/\d+/.exec(answer?.words ?? '')?.[0] ?? 0);
}

function finalReviewQuestion(withNotes: readonly Actor[]): ShownQuestion {
  return {
    id: 'final-review',
    text: 'The final review is in the summary. Accept it, or name the actor whose decision or result you reject.',
    options: [{ key: 'accept', label: 'accept' }, ...withNotes.map((actor) => ({ key: actor, label: `reject, back to the ${actor}` }))],
    recommended: 'accept',
  };
}

function pausedRowQuestions(rows: readonly PausedRow[]): ShownQuestion[] {
  return rows.map((row, index) => ({
    id: `paused-${index + 1}`,
    text: `⏸ ${row.command}: what did it show?`,
    options: [
      { key: 'shown', label: 'it ran; type what it showed' },
      { key: 'skip', label: 'leave it not run; type why' },
    ],
    recommended: 'shown',
  }));
}

function autoAnswerQuestions(answers: readonly string[]): ShownQuestion[] {
  return answers.map((line, index) => ({
    id: `auto-${index + 1}`,
    text: line,
    options: [
      { key: 'keep', label: 'keep what the agents chose' },
      { key: 'change', label: 'change it; type the answer' },
    ],
    recommended: 'keep',
  }));
}

function postmortemActionQuestions(actions: readonly RegExpExecArray[]): ShownQuestion[] {
  return actions.map((match) => ({
    id: match[1] ?? '',
    text: `${match[1]} — ${match[2]}`,
    options: [
      { key: 'yes', label: 'do it' },
      { key: 'no', label: 'leave it' },
    ],
    recommended: 'yes',
  }));
}

function handOffAway(name: string): string {
  return `${name}: the owner did not answer the hand-off question`;
}

function shownPermission(prompt: PermissionPrompt): ShownPermission {
  return { tool: prompt.tool, inputText: prompt.detail.replace(/^[^:]+: /, '').replace(/ \(input .*$/, ''), inputHash: prompt.inputHash, title: prompt.title };
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim() !== '')?.trim().slice(0, 160) ?? 'done';
}

export class SpecRunEngine {
  readonly #deps: EngineDeps;
  #inFlight = 0;
  #slicesOutside = false;
  #sliceStop: SliceRun | undefined;

  constructor(deps: EngineDeps) {
    this.#deps = deps;
  }

  get #control(): RunControl {
    return this.#deps.control;
  }

  async #logs(): Promise<NoteLogs> {
    const logs: NoteLogs = {};
    for (const actor of ACTORS) logs[actor] = logLines(await this.#control.record.noteText(actor));
    logs[SPEC_LOG] = (await this.#control.record.specLog()).filter((line) => LOG_LINE.test(line));
    return logs;
  }

  async baseline(): Promise<void> {
    const checkedCounts = countsOf(await this.#logs());
    this.#control.apply({ kind: 'fields-set', fields: { checkedCounts, writtenLines: [], checkedAt: new Date().toISOString() } });
    await this.#control.save();
  }

  async checkForeign(acceptLines: boolean, atResume = false): Promise<EngineResult | undefined> {
    const logs = await this.#logs();
    const snapshot = this.#control.snapshot;
    const foreign = foreignLines(logs, snapshot.checkedCounts, snapshot.writtenLines);
    if (foreign.length === 0) {
      await this.baseline();
      return undefined;
    }
    const note = await runNote(this.#control.record, snapshot.actor);
    if (!acceptLines) {
      const detail = `${foreign.length} line(s): ${foreign.map((entry) => `${entry.note}: ${lineText(entry.line)}`).join(' | ')}`;
      if (atResume) return { status: 'suspended', stop: 'foreign-line', detail, message: foreignMessage(snapshot.specId, foreign) };
      await this.#control.suspend(note, { stop: 'foreign-line', detail });
      const result = await this.#finishSuspend();
      return { status: 'suspended', stop: 'foreign-line', detail: result?.status === 'suspended' ? result.detail : detail, message: foreignMessage(snapshot.specId, foreign) };
    }
    for (const [source, count] of Object.entries(acceptedCounts(foreign))) {
      const into = source === SPEC_LOG ? note : source;
      await this.#control.own.noteLog(into, `owner accepted lines: ${count} in ${source}`);
    }
    await this.baseline();
    return undefined;
  }

  async #closingActor(): Promise<ClosingActor> {
    return closingActor(this.#control.record);
  }

  async #next(facts: SpecFacts): Promise<NextStep> {
    if (facts.status === 'done') return this.#control.snapshot.postmortem === 'done' ? 'done' : 'postmortem';
    if (facts.status !== 'todo' && isActor(facts.step)) return facts.step;
    const notes = new Map<string, string | undefined>();
    for (const actor of ACTORS) notes.set(actor, await this.#control.record.noteText(actor));
    const next = nextActor({ step: facts.step, status: facts.status }, (actor) => finished(notes.get(actor)));
    return next === 'closed' ? 'done' : next;
  }

  async runUntil(last: RunStep): Promise<EngineResult> {
    if (this.#control.operators.routedSteps === ENGINE_PATH) return new RoutedSteps(this.#stepRoutes(last)).steps();
    for (;;) {
      const suspended = await this.#finishSuspend();
      if (suspended) return suspended;
      const facts = await this.#control.record.spec();
      const next = await this.#next(facts);
      if (next === 'done') return { status: 'success' };
      if (orderIndex(next) > orderIndex(last)) return { status: 'continue' };
      const result = await this.#runStep(next, facts);
      if (result) return result;
    }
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
    if (suspension.stop === 'close-stopped' && actor !== 'postmortem') {
      await this.#control.own.bump('done', 'doing', `close stopped: ${suspension.detail}`);
    } else if (isActor(actor) && suspension.stop !== 'loop-limit' && suspension.stop !== 'foreign-line') {
      const reason =
        suspension.stop === 'clarify'
          ? `${snapshot.openQuestions.length} questions waiting on the owner`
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
      await this.#control.own.noteLog(await this.#closingActor(), `run failed after close: ${reason}`);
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

  async #launch(step: ActorStep): Promise<LaunchEnd> {
    if (this.#control.hangingUp()) return { kind: 'failed', sessionId: '', reason: HUNG_UP_REASON };
    if (this.#inFlight === 0 && (await this.checkForeign(false))) {
      const suspension = this.#control.suspended() ?? { stop: 'foreign-line', detail: '' };
      return { kind: 'suspended', sessionId: '', suspension, text: '' };
    }
    this.#inFlight += 1;
    try {
      if (this.#control.operators.agentTurn === ENGINE_PATH) return await this.#agentTurn(step);
      let current = step;
      for (;;) {
        const outcome = await this.#launchChecked(current);
        const after = await this.#afterTurn(current, turnEndOf(outcome), outcome);
        if (after.kind === 'outcome') return after.outcome;
        current = after.step;
      }
    } finally {
      this.#inFlight -= 1;
    }
  }

  async #agentTurn(step: ActorStep): Promise<LaunchEnd> {
    let launched: LaunchedRunner | undefined;
    let ended: LaunchEnd | undefined;
    const parts: TurnParts<ActorStep> = {
      opening: (turn) => this.#opened(turn),
      runner: (turn) => {
        launched = new LaunchedRunner(this.#deps.launch, this.#control, turn);
        return launched;
      },
      request: (turn) => this.#turnRequest(turn),
      host: (turn) => this.#turnHost(turn),
      away: async () => {},
      withdrawn: async () => {},
      closing: (turn) => this.#closed(turn),
      following: async (turn, end): Promise<TurnFollowing<ActorStep>> => {
        if (launched === undefined) throw new Error(`the turn of ${turn.owner} ran no launch`);
        const after = await this.#afterTurn(turn, end, launched.outcome());
        if (after.kind === 'again') return { kind: 'again', turn: after.step };
        ended = after.outcome;
        return TURN_DONE;
      },
    };
    await new AgentTurn(parts).take(step, new AbortController().signal);
    if (ended === undefined) throw new Error(`the turn of ${step.owner} ended with no outcome`);
    return ended;
  }

  #turnRequest(step: ActorStep): TurnRequest {
    const control = this.#control;
    const profile = stepProfile(control.policy, { ...step, specId: control.specId });
    return {
      step: step.step,
      cwd: step.cwd,
      prompt: step.prompt,
      profile,
      launch: modeNamed(control.definition.permissions, control.permissionMode())?.launch ?? ASKED_EACH,
      skills: turnSkills({ loadsSkills: true }, profile.skills).inRequest,
      start: step.contextStart ?? 'first',
      session: step.resumeSession,
    };
  }

  #turnHost(step: ActorStep): TurnHost {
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

  async #afterTurn(step: ActorStep, end: TurnEnd, outcome: ActorOutcome): Promise<AfterLimit> {
    const followUp = turnFollowUp(end);
    const turn: TurnText = { sessionId: outcome.sessionId, text: outcomeText(outcome) };
    if (followUp.kind === 'asks-words') return this.#afterInterrupt(step, turn);
    const limit = reachedLimitOf(outcome);
    if (followUp.kind === 'meets-limit' && limit !== undefined) return this.#afterContextLimit(step, turn, limit);
    return { kind: 'outcome', outcome: launchEnd(outcome) };
  }

  async #afterInterrupt(step: ActorStep, turn: TurnText): Promise<AfterLimit> {
    const { sessionId, text } = turn;
    await this.#control.own.noteLog(step.noteActor, OWNER_INTERRUPTED);
    if (this.#gated()) return this.#wordsGate(step, turn);
    const asked = await this.#control.askWords({ owner: step.owner, sessionId }, step.noteActor);
    if (this.#control.hangingUp()) return { kind: 'outcome', outcome: { kind: 'failed', sessionId, reason: HUNG_UP_REASON } };
    if (asked.kind === 'away') await this.#control.suspend(step.noteActor, { stop: 'owner-words', detail: OWNER_WORDS_DETAIL });
    const suspension = this.#control.suspended();
    if (suspension) return { kind: 'outcome', outcome: { kind: 'suspended', sessionId, suspension, text } };
    const words = asked.kind === 'words' ? asked.words : '';
    return { kind: 'again', step: resumedStep(step, sessionId, await this.#prompt(interruptedInstruction(words))) };
  }

  #wordsGate(step: ActorStep, turn: TurnText): Promise<AfterLimit> {
    return new HumanGate<WordsOutcome, AfterLimit>('turn-words', {
      ask: async () => {
        const asked = await this.#control.askWords({ owner: step.owner, sessionId: turn.sessionId }, step.noteActor);
        return asked.kind === 'away' && !this.#control.hangingUp() ? GATE_AWAY : { kind: 'answered', answer: asked };
      },
      hold: () => this.#control.suspend(step.noteActor, { stop: 'owner-words', detail: OWNER_WORDS_DETAIL }),
      held: () => this.#wordsTaken(step, turn, ''),
      passed: async (asked) => {
        if (this.#control.hangingUp()) return { kind: 'outcome', outcome: { kind: 'failed', sessionId: turn.sessionId, reason: HUNG_UP_REASON } };
        return this.#wordsTaken(step, turn, asked.kind === 'words' ? asked.words : '');
      },
    }).pass();
  }

  async #wordsTaken(step: ActorStep, turn: TurnText, words: string): Promise<AfterLimit> {
    const suspension = this.#control.suspended();
    if (suspension) return { kind: 'outcome', outcome: { kind: 'suspended', sessionId: turn.sessionId, suspension, text: turn.text } };
    return { kind: 'again', step: resumedStep(step, turn.sessionId, await this.#prompt(interruptedInstruction(words))) };
  }

  #limitOutcome(turn: TurnText, result: EngineResult): AfterLimit {
    const { sessionId, text } = turn;
    const suspension = this.#control.suspended();
    if (suspension) return { kind: 'outcome', outcome: { kind: 'suspended', sessionId, suspension, text } };
    if (result.status === 'continue') return { kind: 'outcome', outcome: { kind: 'ended', sessionId, text } };
    const reason = result.status === 'failed' ? result.reason : result.status === 'refused' ? result.message : 'the context limit ended the step';
    return { kind: 'outcome', outcome: { kind: 'failed', sessionId, reason } };
  }

  async #afterContextLimit(step: ActorStep, outcome: TurnText, end: ReachedLimit): Promise<AfterLimit> {
    const own = this.#control.own;
    const line = contextLimitLine(end);
    if (line !== undefined) await own.noteLog(step.noteActor, line);
    if (end.kind === 'restart') {
      const restarted = await this.#guard(step.noteActor, () => checkLoop(own, step.noteActor, 'criticRestarts'));
      return restarted === 'passed' ? { kind: 'again', step: criticAgain(step) } : this.#limitOutcome(outcome, restarted);
    }
    const counted = await this.#guard(step.noteActor, () => checkLoop(own, step.noteActor, 'handOffs', end.name));
    if (counted !== 'passed') return this.#limitOutcome(outcome, counted);
    if (end.next !== 'fresh' && this.#gated() && this.#control.humanAnswers(step.noteActor, handOffQuestion(end.name, end.written))) return this.#handOffGate(step, outcome, end);
    const choice = end.next === 'fresh' ? 'fresh' : await this.#handOffChoice(step, end);
    if (choice === 'away') {
      await this.#control.suspend(step.noteActor, { stop: 'context-limit', detail: handOffAway(end.name) });
      return this.#limitOutcome(outcome, { status: 'continue' });
    }
    return this.#handOffTaken(step, outcome, end, choice);
  }

  #handOffGate(step: ActorStep, outcome: TurnText, end: HandOffEnd): Promise<AfterLimit> {
    const question = handOffQuestion(end.name, end.written);
    return new HumanGate<readonly ChosenAnswer[], AfterLimit>('hand-off', {
      ask: () => this.#answered(this.#asking(step.owner), [{ id: question.id, text: question.text, options: question.options, recommended: question.recommended }]),
      hold: () => this.#control.suspend(step.noteActor, { stop: 'context-limit', detail: handOffAway(end.name) }),
      held: async () => this.#limitOutcome(outcome, { status: 'continue' }),
      passed: (answers) => this.#handOffTaken(step, outcome, end, answers[0]?.key === 'go-on' ? 'go-on' : 'fresh'),
    }).pass();
  }

  async #handOffTaken(step: ActorStep, outcome: TurnText, end: HandOffEnd, choice: Exclude<HandOffChoice, 'away'>): Promise<AfterLimit> {
    const own = this.#control.own;
    if (choice === 'go-on') {
      return { kind: 'again', step: { ...step, resumeSession: outcome.sessionId, contextStart: 'go-on', prompt: await this.#prompt(GO_ON_PROMPT) } };
    }
    await own.noteLog(step.noteActor, `fresh session: ${end.name}`);
    const note = await this.#control.record.noteText(step.noteActor);
    return { kind: 'again', step: freshStep(step, `${step.prompt}\n\n${freshSessionPrompt(note, end.name)}`) };
  }

  async #handOffChoice(step: ActorStep, end: HandOffEnd): Promise<HandOffChoice> {
    const question = handOffQuestion(end.name, end.written);
    if (!this.#control.humanAnswers(step.noteActor, question)) {
      await this.#control.own.addDecision(`${step.noteActor} ${question.id}: ${question.recommended}, assumed — auto, ${this.#control.today()}`);
      return 'fresh';
    }
    const asked = await this.#control.promptQueue.askQuestions(
      { owner: step.owner, sessionId: this.#control.snapshot.sessions[step.owner]?.sessionId ?? '' },
      [{ id: question.id, text: question.text, options: question.options, recommended: question.recommended }],
    );
    if (asked.kind !== 'answered') return 'away';
    return asked.answers[0]?.key === 'go-on' ? 'go-on' : 'fresh';
  }

  async #launchChecked(step: ActorStep): Promise<ActorOutcome> {
    const opened = await this.#opened(step);
    try {
      return await this.#deps.launch(this.#control, opened);
    } finally {
      await this.#closed(opened);
    }
  }

  async #opened(step: ActorStep): Promise<ActorStep> {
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

  async #closed(step: ActorStep): Promise<void> {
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

  #gated(): boolean {
    return this.#control.operators.humanGate === ENGINE_PATH;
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
    if (this.#gated()) return this.#loopLimitGate(actor, kind, reason);
    const asked = await this.#control.promptQueue.askQuestions(this.#asking(actor), [loopLimitQuestion(reason)]);
    const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
    if (!answer || answer.key === 'stop') {
      await this.#control.suspend(actor, { stop: 'loop-limit', detail: reason });
      return (await this.#finishSuspend()) ?? { status: 'failed', reason };
    }
    return this.#loopLimitAnswered(actor, kind, answer);
  }

  #loopLimitGate(actor: string, kind: LimitKind, reason: string): Promise<EngineResult | 'again'> {
    return new HumanGate<ChosenAnswer, EngineResult | 'again'>('loop-limit', {
      ask: async () => {
        const asked = await this.#control.promptQueue.askQuestions(this.#asking(actor), [loopLimitQuestion(reason)]);
        const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
        return answer === undefined || answer.key === 'stop' ? GATE_AWAY : { kind: 'answered', answer };
      },
      hold: () => this.#control.suspend(actor, { stop: 'loop-limit', detail: reason }),
      held: async () => (await this.#finishSuspend()) ?? { status: 'failed', reason },
      passed: (answer) => this.#loopLimitAnswered(actor, kind, answer),
    }).pass();
  }

  async #loopLimitAnswered(actor: string, kind: LimitKind, answer: ChosenAnswer): Promise<EngineResult | 'again'> {
    const own = this.#control.own;
    const words = answer.words;
    if (answer.key === 'accept') {
      await own.sectionLine(actor, 'Critique', `accepted risk: ${words}`);
      await own.noteLog(actor, kind === 'reentries' ? `limit accepted: reentries: ${words}` : 'critique settled');
      await own.bump(actor, 'doing', `owner accepted: ${words}`);
      return { status: 'continue' };
    }
    if (answer.key === 'decision') await own.sectionLine(actor, 'Clarify', `owner decision at the loop limit: ${words}`);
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
      ...BOUNDARY_CRITICS.map(boundaryOwner).map((owner) => (findings[owner] === undefined ? undefined : `${owner}:\n${findings[owner]}`)),
    ].filter((block): block is string => block !== undefined);
    return blocks.length > 0 ? blocks.join('\n\n') : undefined;
  }

  async #dropFindings(actor: Actor): Promise<void> {
    this.#control.apply({ kind: 'entry-dropped', field: 'findings', key: actor });
    if (actor === 'architect') for (const critic of BOUNDARY_CRITICS) this.#control.apply({ kind: 'entry-dropped', field: 'findings', key: boundaryOwner(critic) });
    await this.#control.save();
  }

  async #phase(actor: Actor): Promise<Phase> {
    const note = await this.#control.record.noteText(actor);
    if (this.#findingsOf(actor) !== undefined && findingsSettled(note)) await this.#dropFindings(actor);
    const findings = this.#findingsOf(actor);
    if (finished(note)) {
      if (dueBoundaryCritics(actor, note).length > 0) return 'boundary';
      if (findings !== undefined) return 'settle';
      return feedbackAfterBoundaryCritics(actor, note) ? 'finished' : 'feedback';
    }
    const texts = sinceLastEntry(note);
    if (!has(texts, 'work written')) return 'work';
    if (actor === 'developer') {
      const slices = planSlices(await this.#deps.specText());
      const sessions = this.#control.snapshot.sessions;
      if (slices.length > 0 && slices.some((slice) => !sessions[slice.name]?.done)) return 'slices';
      if (slices.length > 0 && !this.#control.snapshot.slicesJoined) return 'control';
    }
    if (criticLevel(actor, note) === 'none' || has(texts, 'critique settled')) return 'feedback';
    if (findings !== undefined) return 'settle';
    if (clarifyAfterCritic(texts) && questionBlocks(await this.#control.record.clarify(actor)).length > 0) return 'clarify';
    return 'critic';
  }

  #entryWorks(actor: Actor, line: string): readonly TaskWork<EngineResult | undefined>[] {
    return [
      { run: async () => this.#guardEnd(await this.#guard(actor, () => bumpActor(this.#control.own, actor, 'doing', line))) },
      {
        run: async () => {
          await this.#control.own.moveCard(COLUMNS[actor]);
          return ONWARD;
        },
      },
    ];
  }

  async #enter(actor: Actor, line: string): Promise<EngineResult | undefined> {
    if (this.#control.operators.agentTurn === ENGINE_PATH) {
      return new TaskStep<EngineResult | undefined>(this.#entryWorks(actor, line), undefined).run();
    }
    const entered = await this.#guard(actor, () => bumpActor(this.#control.own, actor, 'doing', line));
    if (entered !== 'passed' && entered.status === 'suspended') return entered;
    if (entered !== 'passed') return entered.status === 'continue' ? undefined : entered;
    await this.#control.own.moveCard(COLUMNS[actor]);
    return undefined;
  }

  async #runStep(next: RunStep, facts: SpecFacts): Promise<EngineResult | undefined> {
    this.#control.apply({ kind: 'fields-set', fields: { actor: next } });
    await this.#control.save();
    if (next === 'close') return this.#close();
    if (next === 'postmortem') return this.#postmortem();
    if (this.#control.agentsAnswerAt(next) !== this.#control.snapshot.auto) return this.#turnAnswering();
    const waiting = reentryWaiting(next, await this.#control.record.noteText(next));
    if (waiting !== undefined || facts.status === 'todo') {
      const entered = await this.#enter(next, waiting ?? `${next} started`);
      if (entered) return entered;
    }
    if ((await this.#control.record.noteText(next)) === undefined) {
      await this.#control.own.openNote(next, CRITIC_LEVELS[next], TITLES[next]);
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
    if (this.#control.operators.routedSteps === ENGINE_PATH) return new DecidedLoop(this.#loopBranches(actor), NO_PROGRESS_LIMIT).loop();
    let idle = 0;
    for (;;) {
      const phase = await this.#phase(actor);
      if (phase === 'finished') return this.#handOn(actor);
      const before = await this.#progressMark(actor, phase);
      const result = await this.#inPhaseSpan(actor, phase, () => this.#runPhase(actor, phase));
      if (result === SLICES_DUE) return result;
      if (result) return result.status === 'continue' ? undefined : result;
      if (this.#control.suspended()) return this.#finishSuspend();
      idle = (await this.#progressMark(actor, await this.#phase(actor))) === before ? idle + 1 : 0;
      if (idle >= 2) return this.#fail(actor, `${actor} ended its turn twice with no progress at ${phase}`);
    }
  }

  #loopBranches(actor: Actor): LoopBranches<LoopPhase, EngineResult | undefined> {
    return {
      decide: async () => {
        const phase = await this.#phase(actor);
        return phase === 'finished' ? { kind: 'finished' } : { kind: 'branch', branch: phase };
      },
      finish: () => this.#handOn(actor),
      mark: (decided: Decided<LoopPhase>) => this.#progressMark(actor, decided.kind === 'finished' ? 'finished' : decided.branch),
      take: async (phase) => this.#phaseEnd(await this.#inPhaseSpan(actor, phase, () => this.#runPhase(actor, phase))),
      held: async () => (this.#control.suspended() ? { kind: 'ended', end: await this.#finishSuspend() } : ONWARD),
      stalled: (phase) => this.#fail(actor, `${actor} ended its turn twice with no progress at ${phase}`),
    };
  }

  #phaseEnd(result: EngineResult | undefined): BranchEnd<EngineResult | undefined> {
    if (result === SLICES_DUE) return { kind: 'ended', end: result };
    if (result) return { kind: 'ended', end: result.status === 'continue' ? undefined : result };
    return ONWARD;
  }

  async #inPhaseSpan<T>(actor: Actor, phase: Phase, work: () => Promise<T>): Promise<T> {
    const outer = this.#control.observation;
    const span = outer?.tracingContext?.currentSpan?.createChildSpan({ type: SpanType.GENERIC, name: `${actor} ${phase}` });
    if (!outer || !span) return work();
    this.#control.observation = { ...outer, tracingContext: { currentSpan: span } };
    try {
      return await work();
    } finally {
      span.end();
      this.#control.observation = outer;
    }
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
    const own = (prompt: string, resume: boolean): ActorStep => ({
      owner: actor,
      noteActor: actor,
      role: 'actor',
      step: phase,
      cwd: '',
      prompt,
      ...(resume && session ? { resumeSession: session } : {}),
    });
    if (phase === 'work') {
      const prompt = await this.#actorPrompt(actor, 'Run your step from your note\'s log. End your turn when the run should start your critic, or when your feedback is written.');
      return this.#outcome(actor, await this.#launch(own(`${prompt}${await this.#turnContext(actor)}`, false)));
    }
    if (phase === 'slices') return this.#slicesOutside ? SLICES_DUE : this.#slices(actor);
    if (phase === 'boundary') return this.#boundaryCritics(actor);
    if (phase === 'control') return this.#joinSlices(actor, session);
    if (phase === 'critic' && this.#control.operators.agentTurn === ENGINE_PATH) return new SecondOpinion(this.#criticOpinion(actor)).opinion();
    if (phase === 'critic') {
      const kind = actor === 'developer' ? 'rounds' : 'critics';
      const guarded = await this.#guard(actor, () => checkLoop(this.#control.own, actor, kind));
      if (guarded !== 'passed') return guarded;
      const note = await this.#control.record.noteText(actor);
      const level = criticLevel(actor, note);
      const outcome = await this.#launch({
        owner: `${actor}-critic`,
        noteActor: actor,
        role: 'critic',
        step: 'critique',
        cwd: '',
        prompt: await this.#prompt(`Level: ${level}. The actor: ${actor}. Read its note with note_read.`),
      });
      if (outcome.kind === 'ended') {
        this.#control.apply({ kind: 'entry-set', field: 'findings', key: actor, entry: outcome.text });
        await this.#control.save();
        return undefined;
      }
      return this.#outcome(actor, outcome);
    }
    if (phase === 'settle') {
      const findings = this.#findingsOf(actor) ?? '';
      const outcome = await this.#launch(
        own(
          await this.#actorPrompt(
            actor,
            `The run's critic returned these findings:\n\n${findings}\n\nSettle them as your brief says, ask the owner what needs the owner through ask_owner, log critique settled, then write your feedback.`,
          ),
          true,
        ),
      );
      if (outcome.kind === 'ended') await this.#dropFindings(actor);
      return this.#outcome(actor, outcome);
    }
    if (phase === 'clarify') return this.#outcome(actor, await this.#launch(own(await this.#actorPrompt(actor, CLARIFY_ASK), true)));
    return this.#outcome(
      actor,
      await this.#launch(own(await this.#actorPrompt(actor, "Go on from your note's log: settle what is still open in ## Clarify, then write your ## Feedback and log feedback written."), true)),
    );
  }

  #criticOpinion(actor: Actor): OpinionParts<LaunchEnd, EngineResult | undefined> {
    return {
      due: async () => {
        const guarded = await this.#guard(actor, () => checkLoop(this.#control.own, actor, actor === 'developer' ? 'rounds' : 'critics'));
        return guarded === 'passed' ? ONWARD : { kind: 'ended', end: guarded };
      },
      asked: async () => {
        const level = criticLevel(actor, await this.#control.record.noteText(actor));
        return this.#launch({
          owner: `${actor}-critic`,
          noteActor: actor,
          role: 'critic',
          step: 'critique',
          cwd: '',
          prompt: await this.#prompt(`Level: ${level}. The actor: ${actor}. Read its note with note_read.`),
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
        await this.#control.own.noteLog(actor, `${BOUNDARY_CRITIC_STARTED}: ${critic.name}`);
        return ONWARD;
      },
      asked: async () =>
        this.#launch({
          owner,
          noteActor: actor,
          role: 'critic',
          step: 'critique',
          cwd: '',
          prompt: await this.#prompt(
            `Level: hard. The actor: ${actor}. Its feedback names a boundary move. Read its note with note_read, then the spec's ## Plan and the ADR. Your one task: ${critic.task}`,
          ),
        }),
      findings: endedText,
      keep: async (findings) => {
        await this.#keepFindings(owner, actor, findings);
        if (!dueBoundaryCritics(actor, await this.#control.record.noteText(actor)).includes(critic)) return ONWARD;
        await this.#control.suspend(actor, { stop: 'blocks', detail: `boundary critic ${critic.name} logged no end` });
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
    await this.#control.own.noteLog(actor, `${BOUNDARY_CRITIC_ENDED}: ${critic.name}`);
  }

  async #boundaryCritics(actor: Actor): Promise<EngineResult | undefined> {
    const note = await this.#control.record.noteText(actor);
    if (this.#control.operators.agentTurn === ENGINE_PATH) {
      for (const critic of dueBoundaryCritics(actor, note)) {
        const opinion = await new SecondOpinion(this.#boundaryOpinion(actor, critic)).opinion();
        if (opinion.kind === 'ended') return opinion.end;
      }
      return undefined;
    }
    for (const critic of dueBoundaryCritics(actor, note)) {
      await this.#control.own.noteLog(actor, `${BOUNDARY_CRITIC_STARTED}: ${critic.name}`);
      const owner = boundaryOwner(critic);
      const outcome = await this.#launch({
        owner,
        noteActor: actor,
        role: 'critic',
        step: 'critique',
        cwd: '',
        prompt: await this.#prompt(
          `Level: hard. The actor: ${actor}. Its feedback names a boundary move. Read its note with note_read, then the spec's ## Plan and the ADR. Your one task: ${critic.task}`,
        ),
      });
      if (outcome.kind !== 'ended') return this.#outcome(actor, outcome);
      await this.#keepFindings(owner, actor, outcome.text);
      if (dueBoundaryCritics(actor, await this.#control.record.noteText(actor)).includes(critic)) {
        await this.#control.suspend(actor, { stop: 'blocks', detail: `boundary critic ${critic.name} logged no end` });
        return this.#finishSuspend();
      }
    }
    return undefined;
  }

  async #outcome(actor: string, outcome: LaunchEnd): Promise<EngineResult | undefined> {
    if (outcome.kind === 'ended') return this.#control.suspended() ? this.#finishSuspend() : undefined;
    if (outcome.kind === 'suspended') return this.#finishSuspend();
    return this.#fail(actor, `${actor} failed: ${this.#shownCut(outcome.reason, 200)}`);
  }

  async #sliceLead(actor: Actor): Promise<SliceLead> {
    const specText = await this.#deps.specText();
    const slices = planSlices(specText);
    const note = await this.#control.record.noteText(actor);
    let count = ownerAgentCount(specText, note);
    if (slices.length > MAX_SLICES_AT_ONCE && count === undefined) {
      if (!sinceLastEntry(note).some(runCountStop)) {
        if (this.#gated()) return { kind: 'result', result: await this.#heldGate('agent-count-held', actor, { stop: 'agents-over-5', detail: slicesWithoutCount(slices.length) }) };
        await this.#control.suspend(actor, { stop: 'agents-over-5', detail: slicesWithoutCount(slices.length) });
        return { kind: 'result', result: await this.#finishSuspend() };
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
    if (stop) return { slice: slice.name, kind: stop.kind, reason: `not started: slice ${stop.slice} ${stop.kind}` };
    return undefined;
  }

  async runSlice(slice: PlannedSlice, tracingContext?: RunObservation['tracingContext']): Promise<SliceRun> {
    const notStarted = this.#notStarted(slice);
    if (notStarted) return notStarted;
    const actor = 'developer';
    const worktree = this.#control.snapshot.sessions[slice.name]?.worktree ?? (await this.#deps.worktrees.ensure(slice.name));
    const known = this.#control.snapshot.sessions[slice.name]?.sessionId;
    this.#control.apply({ kind: 'entry-set', field: 'sessions', key: slice.name, entry: { role: 'slice', noteActor: actor, sessionId: known ?? '', worktree } });
    const back = this.#control.snapshot.findings[slice.name];
    const instruction = back
      ? `The developer sends your slice back: ${back}`
      : known
        ? 'The run was suspended. Check git status in your worktree, then go on with your task.'
        : `You are the slice agent for ${slice.name}${slice.title ? `, ${slice.title}` : ''}. Your worktree is ${worktree}. Build only the tasks of ${slice.name} in the spec's ## Plan, as the developer's ## Work names them.`;
    const outcome = await this.#launch({
      owner: slice.name,
      noteActor: actor,
      role: 'slice',
      step: 'slice',
      cwd: worktree,
      prompt: known ? instruction : await this.#prompt(instruction, worktree),
      ...(known ? { resumeSession: known } : {}),
      ...(tracingContext ? { tracingContext } : {}),
    });
    if (outcome.kind === 'ended') {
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
    if (failed) return this.#fail(actor, `slice ${failed.slice} failed: ${this.#shownCut(failed.reason ?? '', 160)}`);
    return undefined;
  }

  async #slices(actor: Actor): Promise<EngineResult | undefined> {
    if (this.#control.operators.parallelSteps === ENGINE_PATH) return new ParallelSteps(this.#sliceBranches(actor)).steps();
    const lead = await this.#sliceLead(actor);
    if (lead.kind === 'result') return lead.result;
    this.#sliceStop = undefined;
    const runs = await Promise.all(lead.slices.slice(0, lead.concurrency).map((slice) => this.runSlice(slice)));
    return this.#slicesSettled(actor, runs);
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
        result = await this.runUntil('developer');
      } finally {
        this.#slicesOutside = false;
      }
      if (result !== SLICES_DUE) return { kind: 'result', result };
      const lead = await this.#sliceLead('developer');
      this.#sliceStop = undefined;
      if (lead.kind === 'slices') return lead;
      if (lead.result) return { kind: 'result', result: lead.result };
    }
  }

  async developerJoin(runs: SliceRun[]): Promise<EngineResult | undefined> {
    const settled = await this.#slicesSettled('developer', runs);
    if (settled) return settled;
    if ((await this.#phase('developer')) !== 'control') return undefined;
    const session = this.#control.snapshot.sessions.developer?.sessionId;
    const joined = await this.#inPhaseSpan('developer', 'control', () => this.#joinSlices('developer', session));
    return joined?.status === 'continue' ? undefined : joined;
  }

  async #joinSlices(actor: Actor, session: string | undefined): Promise<EngineResult | undefined> {
    const slices = planSlices(await this.#deps.specText());
    const sessions = this.#control.snapshot.sessions;
    const list = slices.map((slice) => `- ${slice.name}: worktree ${sessions[slice.name]?.worktree ?? ''}`).join('\n');
    const instruction = `The slices ended:\n${list}\n\nRead each diff, bring them in one at a time, and run the tests after each. To send a slice back, end your turn with one line per slice: slice back: <slice>: <what is wrong>.`;
    const outcome = await this.#launch({
      owner: actor,
      noteActor: actor,
      role: 'actor',
      step: 'control',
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
    const cleanup = this.#deps.worktrees.removeJoined(slices.map((slice) => slice.name));
    for (const line of keptSliceLines(cleanup)) await this.#control.own.noteLog(actor, line);
    return undefined;
  }

  async #handOn(actor: Actor): Promise<EngineResult | undefined> {
    const note = await this.#control.record.noteText(actor);
    const first = feedbackFirstLine(note);
    const own = this.#control.own;
    if (actor === 'developer' && first.startsWith('not a fix:')) return this.#enter('architect', first);
    if (actor === 'qa' && /^- \[ \] fix:/m.test(await this.#deps.specText())) return this.#enter('developer', 'qa red: fix rows');
    const question = actor === 'analyst' && first.startsWith(QUESTION_ANSWERED);
    if (question || actor === 'qa') {
      const { reviewsAtEnd } = this.#control.answerPolicy.traits;
      if (!reviewsAtEnd && this.#control.snapshot.auto) {
        const left = await this.#leaveAgentAnswers();
        if (left.kind === 'moved') return left.result;
      }
      if (reviewsAtEnd && !has(sinceLastEntry(note), FINAL_REVIEW_ACCEPTED)) {
        if (has(sinceLastEntry(note), BODY_WRITTEN)) return this.#finalReview(actor);
        if (this.#gated()) return this.#heldGate('final-review-held', actor, { stop: 'final-review', detail: noFinalReview(actor) });
        await this.#control.suspend(actor, { stop: 'final-review', detail: noFinalReview(actor) });
        return this.#finishSuspend();
      }
      const paused = await this.#settlePausedRows(actor);
      if (paused) return paused;
    }
    if (question) {
      await own.bump('done', 'doing', first.slice(QUESTION_ANSWERED.length).trim());
      return undefined;
    }
    const after = actorAfter(actor);
    if (after === 'close') {
      await own.bump('done', 'doing', `${actor} done: ${first || 'feedback written'}`);
      return undefined;
    }
    return this.#enter(after, `${actor} done: ${first || 'feedback written'}`);
  }

  async #close(): Promise<EngineResult | undefined> {
    return this.#closeItems('close');
  }

  async #postmortem(): Promise<EngineResult | undefined> {
    return this.#closeItems('postmortem');
  }

  async #turnContext(actor: Actor): Promise<string> {
    const attachments = this.#control.checkedPlan()?.context[loopBranchName(actor, LOOP_BRANCH.work)] ?? [];
    if (attachments.length === 0) return '';
    const { place } = this.#control.record.actionPlace();
    const parts = await stepContext(attachments, this.#control.keyedParts.contextSources, place, 'turn-start');
    if (parts.length === 0) return '';
    this.#control.launchLog.contextRead(place.subjectKey, actor, parts.map((part) => part.origin));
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
    this.#control.apply({ kind: 'fields-set', fields: { postmortem: step === 'close' ? 'none' : 'done' } });
    await this.#control.save();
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
          owner: 'close',
          noteActor: closing,
          role: 'close',
          step: 'close',
          cwd: '',
          prompt: await this.#prompt('Close the spec from step 1.'),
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
        await this.#control.suspend(await this.#closingActor(), { stop: 'close-stopped', detail: `close commit failed: ${refused}` });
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
      role: 'postmortem',
      step: 'postmortem',
      cwd: await this.#control.record.postmortemCwd(),
      prompt: await this.#prompt('Write the entry.'),
    });
    if (outcome.kind === 'failed') return this.#fail('done', `postmortem failed: ${this.#shownCut(outcome.reason, 200)}`);
    if (outcome.kind === 'suspended') {
      const entry = outcome.suspension.stop === 'postmortem-actions' ? this.#control.snapshot.postmortemEntry : undefined;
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
    if (this.#gated()) {
      return new HumanGate<readonly ChosenAnswer[], 'ended' | EngineResult | undefined>('postmortem-actions', {
        ask: () => this.#answered({ owner: 'postmortem', sessionId: session }, postmortemActionQuestions(actions)),
        hold: async () => this.#control.suspend(await this.#closingActor(), { stop: 'postmortem-actions', detail: `${actions.length} actions waiting on the owner` }),
        held: () => this.#finishSuspend(),
        passed: (answers) => this.#actionsAnswered(session, answers),
      }).pass();
    }
    const asked = await this.#control.promptQueue.askQuestions({ owner: 'postmortem', sessionId: session }, postmortemActionQuestions(actions));
    if (asked.kind !== 'answered') {
      await this.#control.suspend(await this.#closingActor(), { stop: 'postmortem-actions', detail: `${actions.length} actions waiting on the owner` });
      return this.#finishSuspend();
    }
    return this.#actionsAnswered(session, asked.answers);
  }

  async #actionsAnswered(session: string, asked: readonly ChosenAnswer[]): Promise<'ended' | EngineResult | undefined> {
    const answers = asked.map((answer) => `${answer.id}: ${answer.key} "${answer.words}"`).join('\n');
    const outcome = await this.#launch({
      owner: 'postmortem',
      noteActor: await this.#closingActor(),
      role: 'postmortem',
      step: 'postmortem',
      cwd: await this.#control.record.postmortemCwd(),
      prompt: `The owner answered the actions:\n${answers}\n\nExecute the agreed actions and return the entry's ticks.`,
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
    if (stop && stop !== 'foreign-line' && facts.status === 'blocked') {
      await this.#control.own.bump(facts.step, 'doing', `resumed after ${stop}`);
    }
    if (stop === 'permission-prompt') return this.#reaskPermissions(pending);
    if (stop === 'owner-words') return this.#reaskWords(pending);
    if (stop === 'clarify' && detail === LEAVING_AUTO) return this.leaveAuto();
    if (stop === 'clarify') return this.#reaskQuestions(pending);
    if (stop === 'final-review' && options.leavingAuto) return undefined;
    const closing = await this.#closingActor();
    if (stop === 'final-review' && (await this.#reviewAccepted(closing))) return undefined;
    if (stop === 'final-review' && detail === noFinalReview(closing) && !(await this.#bodyWritten(closing))) return this.#finalReviewBody(closing);
    if (stop === 'final-review') return this.#finalReview(closing);
    return undefined;
  }

  async #finalReviewBody(closing: ClosingActor): Promise<EngineResult | undefined> {
    const session = this.#control.snapshot.sessions[closing]?.sessionId;
    const outcome = await this.#launch({
      owner: closing,
      noteActor: closing,
      role: 'actor',
      step: 'final-review',
      cwd: '',
      prompt: session ? FINAL_REVIEW_BODY_ASK : await this.#prompt(FINAL_REVIEW_BODY_ASK),
      ...(session ? { resumeSession: session } : {}),
    });
    return this.#outcome(closing, outcome);
  }

  async #reaskPermissions(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    if (this.#gated()) return this.#permissionGates(pending);
    for (const prompt of pending) {
      if (prompt.kind !== 'permission') continue;
      const answer = await this.#control.queue.askPermission({ owner: prompt.owner, sessionId: prompt.sessionId }, shownPermission(prompt));
      if (answer.kind === 'away') {
        await this.#control.suspend(prompt.noteActor, { stop: 'permission-prompt', detail: prompt.detail });
        return this.#finishSuspend();
      }
      const allowed = answer.kind === 'allow';
      if (allowed) this.#control.grant(prompt.sessionId, prompt.inputHash);
      await this.#control.own.noteLog(prompt.noteActor, `owner ${allowed ? 'allowed' : 'denied'} ${prompt.inputHash}`);
      const outcome = await this.#resumeSession(prompt, allowed ? OWNER_ALLOWED : OWNER_DENIED);
      if (outcome.kind !== 'ended') return this.#outcome(prompt.noteActor, outcome);
    }
    return undefined;
  }

  async #permissionGates(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    for (const prompt of pending) {
      if (prompt.kind !== 'permission') continue;
      const gate = await new HumanGate<PermissionOutcome, BranchEnd<EngineResult | undefined>>('resumed-permission', {
        ask: async () => {
          const answer = await this.#control.queue.askPermission({ owner: prompt.owner, sessionId: prompt.sessionId }, shownPermission(prompt));
          return answer.kind === 'away' ? GATE_AWAY : { kind: 'answered', answer };
        },
        hold: () => this.#control.suspend(prompt.noteActor, { stop: 'permission-prompt', detail: prompt.detail }),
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
    await this.#control.own.noteLog(prompt.noteActor, `owner ${allowed ? 'allowed' : 'denied'} ${prompt.inputHash}`);
    return this.#resumedEnd(prompt, await this.#resumeSession(prompt, allowed ? OWNER_ALLOWED : OWNER_DENIED));
  }

  async #resumedEnd(prompt: DeepReadonly<PendingPrompt>, outcome: LaunchEnd): Promise<BranchEnd<EngineResult | undefined>> {
    return outcome.kind === 'ended' ? ONWARD : { kind: 'ended', end: await this.#outcome(prompt.noteActor, outcome) };
  }

  async #reaskWords(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    if (this.#gated()) return this.#wordsGates(pending);
    for (const prompt of pending) {
      if (prompt.kind !== 'words') continue;
      const asked = await this.#control.askWords({ owner: prompt.owner, sessionId: prompt.sessionId }, prompt.noteActor);
      if (asked.kind === 'away') {
        await this.#control.suspend(prompt.noteActor, { stop: 'owner-words', detail: OWNER_WORDS_DETAIL });
        return this.#finishSuspend();
      }
      const outcome = await this.#resumeSession(prompt, await this.#prompt(interruptedInstruction(asked.words)));
      if (outcome.kind !== 'ended') return this.#outcome(prompt.noteActor, outcome);
    }
    return undefined;
  }

  async #wordsGates(pending: readonly DeepReadonly<PendingPrompt>[]): Promise<EngineResult | undefined> {
    for (const prompt of pending) {
      if (prompt.kind !== 'words') continue;
      const gate = await new HumanGate<string, BranchEnd<EngineResult | undefined>>('resumed-words', {
        ask: async () => {
          const asked = await this.#control.askWords({ owner: prompt.owner, sessionId: prompt.sessionId }, prompt.noteActor);
          return asked.kind === 'away' ? GATE_AWAY : { kind: 'answered', answer: asked.words };
        },
        hold: () => this.#control.suspend(prompt.noteActor, { stop: 'owner-words', detail: OWNER_WORDS_DETAIL }),
        held: async () => ({ kind: 'ended', end: await this.#finishSuspend() }),
        passed: async (words) => this.#resumedEnd(prompt, await this.#resumeSession(prompt, await this.#prompt(interruptedInstruction(words)))),
      }).pass();
      if (gate.kind === 'ended') return gate.end;
    }
    return undefined;
  }

  async #resumeSession(prompt: DeepReadonly<PendingPrompt>, text: string): Promise<LaunchEnd> {
    const role = (this.#control.snapshot.sessions[prompt.owner]?.role as ActorRole | undefined) ?? 'actor';
    const outcome = await this.#launch({
      owner: prompt.owner,
      noteActor: prompt.noteActor,
      role,
      step: 'resume',
      cwd: this.#control.snapshot.sessions[prompt.owner]?.worktree ?? (role === 'postmortem' ? await this.#control.record.postmortemCwd() : ''),
      prompt: text,
      resumeSession: prompt.sessionId,
    });
    const record = this.#control.snapshot.sessions[prompt.owner];
    if (outcome.kind === 'ended' && record?.role === 'slice') this.#control.apply({ kind: 'entry-changed', field: 'sessions', key: prompt.owner, changes: { done: true } });
    if (outcome.kind === 'ended' && record?.role === 'critic') await this.#keepFindings(prompt.owner, prompt.noteActor, outcome.text);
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
    return has(sinceLastEntry(await this.#control.record.noteText(closing)), BODY_WRITTEN);
  }

  async #askAgentCount(total: number): Promise<EngineResult | undefined> {
    if (this.#gated()) return this.#agentCountGate(total);
    const asked = await this.#control.promptQueue.askQuestions({ owner: 'developer', sessionId: '' }, [agentCountQuestion(total)]);
    const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
    const count = agentCountOf(answer, total);
    if (!answer || count <= 0) {
      await this.#control.suspend('developer', { stop: 'agents-over-5', detail: slicesWithoutCount(total) });
      return this.#finishSuspend();
    }
    await this.#control.own.sectionLine('developer', 'Clarify', runAnswerLine(count, answer.words, this.#control.today()));
    return undefined;
  }

  #agentCountGate(total: number): Promise<EngineResult | undefined> {
    return new HumanGate<{ readonly count: number; readonly words: string }, EngineResult | undefined>('agent-count', {
      ask: async () => {
        const asked = await this.#control.promptQueue.askQuestions({ owner: 'developer', sessionId: '' }, [agentCountQuestion(total)]);
        const answer = asked.kind === 'answered' ? asked.answers[0] : undefined;
        const count = agentCountOf(answer, total);
        return answer === undefined || count <= 0 ? GATE_AWAY : { kind: 'answered', answer: { count, words: answer.words } };
      },
      hold: () => this.#control.suspend('developer', { stop: 'agents-over-5', detail: slicesWithoutCount(total) }),
      held: () => this.#finishSuspend(),
      passed: async ({ count, words }) => {
        await this.#control.own.sectionLine('developer', 'Clarify', runAnswerLine(count, words, this.#control.today()));
        return undefined;
      },
    }).pass();
  }

  async #reviewAccepted(closing: ClosingActor): Promise<boolean> {
    return has(sinceLastEntry(await this.#control.record.noteText(closing)), FINAL_REVIEW_ACCEPTED);
  }

  async #atFinalReview(): Promise<boolean> {
    const closing = await this.#closingActor();
    if ((await this.#control.record.spec()).step !== closing) return false;
    const note = await this.#control.record.noteText(closing);
    return finished(note) && !has(sinceLastEntry(note), FINAL_REVIEW_ACCEPTED);
  }

  async #reviewerUnfinished(closing: ClosingActor): Promise<EngineResult | undefined> {
    if (finished(await this.#control.record.noteText(closing))) return undefined;
    const detail = reviewerUnfinished(closing);
    await this.#control.suspend(closing, { stop: 'blocks', detail });
    return (await this.#finishSuspend()) ?? { status: 'suspended', stop: 'blocks', detail };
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
    if (this.#gated()) {
      return new HumanGate<readonly ChosenAnswer[], EngineResult | undefined>('final-review', {
        ask: () => this.#answered({ owner: closing, sessionId: '' }, [finalReviewQuestion(withNotes)]),
        hold: () => this.#control.suspend(closing, { stop: 'final-review', detail: FINAL_REVIEW_WAITS_ON_OWNER }),
        held: () => this.#finishSuspend(),
        passed: (answers) => this.#finalReviewAnswered(closing, answers[0]),
      }).pass();
    }
    const asked = await this.#control.promptQueue.askQuestions({ owner: closing, sessionId: '' }, [finalReviewQuestion(withNotes)]);
    if (asked.kind !== 'answered') {
      await this.#control.suspend(closing, { stop: 'final-review', detail: FINAL_REVIEW_WAITS_ON_OWNER });
      return this.#finishSuspend();
    }
    return this.#finalReviewAnswered(closing, asked.answers[0]);
  }

  async #finalReviewAnswered(closing: ClosingActor, answer: ChosenAnswer | undefined): Promise<EngineResult | undefined> {
    if (!answer || answer.key === 'accept') return this.#acceptFinalReview(closing, answer?.words ?? '');
    if (!isActor(answer.key)) return undefined;
    await this.#control.own.sectionLine(answer.key, 'Clarify', `final review: ${answer.words}`);
    return this.#enter(answer.key, `final review: ${answer.words}`);
  }

  async #settlePausedRows(closing: ClosingActor): Promise<EngineResult | undefined> {
    const rows = pausedRows(await this.#deps.specText());
    if (rows.length === 0) return undefined;
    if (this.#gated()) {
      return new HumanGate<readonly ChosenAnswer[], EngineResult | undefined>('paused-rows', {
        ask: () => this.#answered({ owner: closing, sessionId: '' }, pausedRowQuestions(rows)),
        hold: () => this.#control.suspend(closing, { stop: 'final-review', detail: `${rows.length} paused rows wait on the owner` }),
        held: () => this.#finishSuspend(),
        passed: (answers) => this.#pausedRowsAnswered(rows, answers),
      }).pass();
    }
    const asked = await this.#control.promptQueue.askQuestions({ owner: closing, sessionId: '' }, pausedRowQuestions(rows));
    if (asked.kind !== 'answered') {
      await this.#control.suspend(closing, { stop: 'final-review', detail: `${rows.length} paused rows wait on the owner` });
      return this.#finishSuspend();
    }
    return this.#pausedRowsAnswered(rows, asked.answers);
  }

  async #pausedRowsAnswered(rows: readonly PausedRow[], answers: readonly ChosenAnswer[]): Promise<EngineResult | undefined> {
    const date = this.#control.today();
    await this.#control.own.writeRowResults(
      rows.map((row, index) => {
        const answer = answers[index];
        const words = answer?.words ?? '';
        return { line: row.line, result: answer?.key === 'skip' ? `⏭ not run — ${words}, ${date}` : `✅ ${words} (owner, ${date})` };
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
    const changed: ChangedAnswer[] = [];
    const answers = (await this.#control.record.autoAnswers()).split('\n').filter((line) => line.trim() !== '');
    if (answers.length > 0 && this.#gated()) {
      return new HumanGate<readonly ChosenAnswer[], LeftAgentAnswers>('leaving-auto', {
        ask: () => this.#answered({ owner: 'run', sessionId: '' }, autoAnswerQuestions(answers)),
        hold: async () => this.#control.suspend(await runNote(this.#control.record, this.#control.snapshot.actor), { stop: 'clarify', detail: LEAVING_AUTO }),
        held: async () => ({ kind: 'moved', result: await this.#finishSuspend() }),
        passed: async (asked) => this.#agentAnswersLeft(reviewed, await this.#autoAnswersChosen(answers, asked)),
      }).pass();
    }
    if (answers.length > 0) {
      const asked = await this.#control.promptQueue.askQuestions({ owner: 'run', sessionId: '' }, autoAnswerQuestions(answers));
      if (asked.kind !== 'answered') {
        await this.#control.suspend(await runNote(this.#control.record, this.#control.snapshot.actor), { stop: 'clarify', detail: LEAVING_AUTO });
        return { kind: 'moved', result: await this.#finishSuspend() };
      }
      changed.push(...(await this.#autoAnswersChosen(answers, asked.answers)));
    }
    return this.#agentAnswersLeft(reviewed, changed);
  }

  async #autoAnswersChosen(answers: readonly string[], asked: readonly ChosenAnswer[]): Promise<ChangedAnswer[]> {
    const changed: ChangedAnswer[] = [];
    for (const [index, answer] of asked.entries()) {
      const actor = (answers[index] ?? '').split(':')[0] ?? '';
      if (!isActor(actor)) continue;
      await this.#control.own.sectionLine(actor, 'Clarify', `leaving auto: ${answer.key}. "${answer.words}"`);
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
      await this.#control.own.noteLog(await this.#closingActor(), `leaving auto: the spec is closed, so no actor runs again: ${actors}`);
      return STAYED;
    }
    const earliest = ACTORS.flatMap((actor) => changed.filter((change) => change.actor === actor))[0];
    if (earliest) return { kind: 'moved', result: await this.#enter(earliest.actor, `owner: ${earliest.words}`) };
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
