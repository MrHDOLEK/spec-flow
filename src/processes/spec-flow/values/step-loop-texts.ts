import type { ChosenAnswer, ShownQuestion } from '../../../core/process-engine/values/index.ts';
import type { Actor } from './actor-names.ts';
import type { BoardColumn } from './board-columns.ts';
import type { ClosingActor } from './closing-actor.ts';
import type { NamedStop } from './named-stops.ts';
import { FINAL_REVIEW_WAITS } from './progress-texts.ts';
import { ASSUMED_WORDS } from './owner-ask-texts.ts';

export const ACTOR = {
  analyst: 'analyst',
  researcher: 'researcher',
  architect: 'architect',
  developer: 'developer',
  qa: 'qa',
} as const satisfies Record<Actor, Actor>;

export const STEP_PHASE = {
  work: 'work',
  slices: 'slices',
  control: 'control',
  critic: 'critic',
  clarify: 'clarify',
  boundary: 'boundary',
  settle: 'settle',
  feedback: 'feedback',
  finished: 'finished',
} as const;

export type StepPhase = (typeof STEP_PHASE)[keyof typeof STEP_PHASE];

export const CLOSING_STEP = { close: 'close', postmortem: 'postmortem' } as const;

export const LAUNCH_WRITES_HAND_OFF = 'the launch of this turn writes its own hand-off';

export const LAUNCH_STEP = {
  critique: 'critique',
  slice: 'slice',
  control: 'control',
  finalReview: 'final-review',
  resume: 'resume',
  close: 'close',
  postmortem: 'postmortem',
} as const;

export const STOP = {
  clarify: 'clarify',
  blocks: 'blocks',
  loopLimit: 'loop-limit',
  agentsOver5: 'agents-over-5',
  postmortemActions: 'postmortem-actions',
  permissionPrompt: 'permission-prompt',
  finalReview: 'final-review',
  closeStopped: 'close-stopped',
  foreignLine: 'foreign-line',
  contextLimit: 'context-limit',
  ownerWords: 'owner-words',
} as const satisfies Record<string, NamedStop>;

export const CRITIQUE_SECTION = 'Critique';

export const CRITIQUE_SETTLED = 'critique settled';

export const RUN_SUSPENDED = 'run suspended';

export const GO_ON_PROMPT = 'Go on with your step from where you stopped. The run raised your context limit to 95 % of the window.';

export const CLARIFY_STOPPED = 'run suspended: clarify';

export const LEAVING_AUTO = 'leaving auto';

export const REENTRY_STOP = /^run suspended: loop-limit: loop limit: (\S+) reentries \((.*)\)$/;

export const OWNER_ROUND_LIVE =
  ' The run stopped for an answer of the owner before, with reopened or agents-over-5. At this resume ask_owner asks the owner live, also with auto: ask that open question through ask_owner, and do not stop for it again.';

export const BODY_WRITTEN = `run suspended: final-review: ${FINAL_REVIEW_WAITS}`;

export const ACTOR_COLUMNS: Record<Actor, BoardColumn> = {
  analyst: 'Analyst',
  researcher: 'Researcher',
  architect: 'Architect',
  developer: 'Developer',
  qa: 'QA',
};

export const ACTOR_CRITIC_LEVELS: Record<Actor, 'hard' | 'balanced' | 'none'> = {
  analyst: 'hard',
  researcher: 'hard',
  architect: 'hard',
  developer: 'balanced',
  qa: 'none',
};

export const ACTOR_NOTE_TITLES: Record<Actor, string> = {
  analyst: 'Analyst — why',
  researcher: 'Researcher — what',
  architect: 'Architect — how',
  developer: 'Developer',
  qa: 'QA',
};

export const WRITTEN_CRITIC_LEVEL = /^critic: (\w+)$/m;

export const FINAL_REVIEW_ACCEPTED = 'final review accepted';

export const FINAL_REVIEW_WAITS_ON_OWNER = 'the final review waits on the owner';

export const OWNER_ALLOWED = 'The owner allowed the call you asked for. Make the same call again.';

export function noFinalReview(actor: ClosingActor): string {
  return `${actor} ended with auto on and no accepted final review: the owner answers the final review`;
}

export function reviewerUnfinished(actor: ClosingActor): string {
  return `the final review was accepted, but ${actor}'s note has no feedback written. ${actor} writes it at the resume`;
}

export const NO_FINAL_REVIEW = noFinalReview('qa');

export const QA_UNFINISHED = reviewerUnfinished('qa');

export const BOUNDARY_MOVED = 'boundary moved:';

export const BOUNDARY_CRITIC_STARTED = 'boundary critic started';

export const BOUNDARY_CRITIC_ENDED = 'boundary critic ended';

export const FINAL_REVIEW_BODY_ASK =
  'The run found no accepted final review in your last entry. Write the final review body as your brief says, pass it to final_review, and end your step.';

export const CLARIFY_ASK =
  'The run stopped at your clarify round, after your critic. Ask the open questions in your ## Clarify, each with **Answer:** —, through ask_owner. Then settle what is still open, log critique settled, write your ## Feedback and log feedback written. The run starts no new critic.';

export const WORK_ASK = "Run your step from your note's log. End your turn when the run should start your critic, or when your feedback is written.";

export const FEEDBACK_ASK = "Go on from your note's log: settle what is still open in ## Clarify, then write your ## Feedback and log feedback written.";

export const SLICE_RESUMED_ASK = 'The run was suspended. Check git status in your worktree, then go on with your task.';

export const CLOSE_ASK = 'Close the spec from step 1.';

export const QA_RED_LINE = 'qa red: fix rows';

export const NOT_A_FIX = 'not a fix:';

export const FIX_ROW = /^- \[ \] fix:/m;

export const BOUNDARY_CRITICS = [
  { name: 'scale', task: "Add units at the Why's scale by the plan's steps, and count the files, the lines and the first limit that breaks." },
  { name: 'losing-option', task: 'Argue the strongest losing option.' },
] as const;

export type BoundaryCritic = (typeof BOUNDARY_CRITICS)[number];

export function boundaryOwner(critic: BoundaryCritic): string {
  return `architect-boundary-${critic.name}`;
}

export function boundaryStartedLine(name: string): string {
  return `${BOUNDARY_CRITIC_STARTED}: ${name}`;
}

export function boundaryEndedLine(name: string): string {
  return `${BOUNDARY_CRITIC_ENDED}: ${name}`;
}

export function boundaryUnendedText(name: string): string {
  return `boundary critic ${name} logged no end`;
}

export function boundaryAsk(actor: string, task: string): string {
  return `Level: hard. The actor: ${actor}. Its feedback names a boundary move. Read its note with note_read, then the spec's ## Plan and the ADR. Your one task: ${task}`;
}

export function criticOwner(actor: string): string {
  return `${actor}-critic`;
}

export function criticAsk(level: string, actor: string): string {
  return `Level: ${level}. The actor: ${actor}. Read its note with note_read.`;
}

export function settleAsk(findings: string): string {
  return `The run's critic returned these findings:\n\n${findings}\n\nSettle them as your brief says, ask the owner what needs the owner through ask_owner, log critique settled, then write your feedback.`;
}

export function findingsBlock(name: string, findings: string): string {
  return `${name}:\n${findings}`;
}

export function acceptedLinesLine(count: number, source: string): string {
  return `owner accepted lines: ${count} in ${source}`;
}

export function closeStoppedLine(detail: string): string {
  return `close stopped: ${detail}`;
}

export function questionsWaitingText(count: number): string {
  return `${count} questions waiting on the owner`;
}

export function failedAfterCloseLine(reason: string): string {
  return `run failed after close: ${reason}`;
}

export function requestBeforeRunnerText(name: string): string {
  return `the turn of ${name} asked for its request before its runner`;
}

export function noLaunchText(name: string): string {
  return `the turn of ${name} ran no launch`;
}

export function noOutcomeText(name: string): string {
  return `the turn of ${name} ended with no outcome`;
}

export function freshPrompt(prompt: string, handOff: string): string {
  return `${prompt}\n\n${handOff}`;
}

export function ownerAcceptedLine(words: string): string {
  return `owner accepted: ${words}`;
}

export const CONTEXT_LIMIT_ENDED = 'the context limit ended the step';

export const POSTMORTEM_ASK = 'Write the entry.';

export function freshSessionLine(name: string): string {
  return `fresh session: ${name}`;
}

export function assumedDecisionLine(actor: string, question: { readonly id: string; readonly recommended: string }, date: string): string {
  return `${actor} ${question.id}: ${question.recommended}, ${ASSUMED_WORDS}, ${date}`;
}

export function acceptedRiskLine(words: string): string {
  return `accepted risk: ${words}`;
}

export function reentriesAcceptedLine(words: string): string {
  return `limit accepted: reentries: ${words}`;
}

export function resumedAfterLine(stop: string): string {
  return `resumed after ${stop}`;
}

export function postmortemFailedText(reason: string): string {
  return `postmortem failed: ${reason}`;
}

export function loopLimitDecisionLine(words: string): string {
  return `owner decision at the loop limit: ${words}`;
}

export function noProgressText(actor: string, phase: string): string {
  return `${actor} ended its turn twice with no progress at ${phase}`;
}

export function phaseSpanName(actor: string, phase: string): string {
  return `${actor} ${phase}`;
}

export function actorFailedText(actor: string, reason: string): string {
  return `${actor} failed: ${reason}`;
}

export function laneNotStartedText(lane: string, kind: string): string {
  return `not started: slice ${lane} ${kind}`;
}

export function laneFailedText(lane: string, reason: string): string {
  return `slice ${lane} failed: ${reason}`;
}

export function laneBackAsk(back: string): string {
  return `The developer sends your slice back: ${back}`;
}

export function laneAsk(lane: string, title: string, worktree: string): string {
  return `You are the slice agent for ${lane}${title ? `, ${title}` : ''}. Your worktree is ${worktree}. Build only the tasks of ${lane} in the spec's ## Plan, as the developer's ## Work names them.`;
}

export function joinAsk(lanes: readonly { readonly name: string; readonly worktree: string }[]): string {
  const list = lanes.map((lane) => `- ${lane.name}: worktree ${lane.worktree}`).join('\n');
  return `The slices ended:\n${list}\n\nRead each diff, bring them in one at a time, and run the tests after each. To send a slice back, end your turn with one line per slice: slice back: <slice>: <what is wrong>.`;
}

export function doneLine(actor: string, first: string): string {
  return `${actor} done: ${first || 'feedback written'}`;
}

export function closeCommitFailedText(refused: string): string {
  return `close commit failed: ${refused}`;
}

export function actionsWaitingText(count: number): string {
  return `${count} actions waiting on the owner`;
}

export function actionsAnsweredAsk(answers: string): string {
  return `The owner answered the actions:\n${answers}\n\nExecute the agreed actions and return the entry's ticks.`;
}

export function permissionAnsweredLine(allowed: boolean, inputHash: string): string {
  return `owner ${allowed ? 'allowed' : 'denied'} ${inputHash}`;
}

export function pausedRowsWaitingText(count: number): string {
  return `${count} paused rows wait on the owner`;
}

export function rowSkippedText(words: string, date: string): string {
  return `⏭ not run — ${words}, ${date}`;
}

export function rowShownText(words: string, date: string): string {
  return `✅ ${words} (owner, ${date})`;
}

export function closedLeavingAutoLine(actors: string): string {
  return `leaving auto: the spec is closed, so no actor runs again: ${actors}`;
}

export function ownerWordsLine(words: string): string {
  return `owner: ${words}`;
}

export function handOffAway(name: string): string {
  return `${name}: the owner did not answer the hand-off question`;
}

export function loopLimitQuestion(reason: string): ShownQuestion {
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

export function agentCountQuestion(total: number, atOnce: number): ShownQuestion {
  return {
    id: 'agents-over-5',
    text: `The plan names ${total} slices, one agent each, and the owner named no count. How many agents run at once?`,
    options: [
      { key: 'five', label: `${atOnce} at once, the rest after them` },
      { key: 'all', label: `all ${total} at once` },
      { key: 'count', label: 'another count; type it' },
    ],
    recommended: 'five',
  };
}

export function agentCountOf(answer: ChosenAnswer | undefined, total: number, atOnce: number): number {
  return answer?.key === 'five' ? atOnce : answer?.key === 'all' ? total : Number(/\d+/.exec(answer?.words ?? '')?.[0] ?? 0);
}

export function finalReviewQuestion(withNotes: readonly Actor[]): ShownQuestion {
  return {
    id: 'final-review',
    text: 'The final review is in the summary. Accept it, or name the actor whose decision or result you reject.',
    options: [{ key: 'accept', label: 'accept' }, ...withNotes.map((actor) => ({ key: actor, label: `reject, back to the ${actor}` }))],
    recommended: 'accept',
  };
}

export function pausedRowQuestions(rows: readonly { readonly command: string }[]): ShownQuestion[] {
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

export function autoAnswerQuestions(answers: readonly string[]): ShownQuestion[] {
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

export function postmortemActionQuestions(actions: readonly RegExpExecArray[]): ShownQuestion[] {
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
