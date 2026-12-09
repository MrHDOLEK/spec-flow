import {
  type Actor,
  ACTOR,
  ACTOR_CRITIC_LEVELS,
  BOUNDARY_CRITIC_ENDED,
  BOUNDARY_CRITIC_STARTED,
  BOUNDARY_CRITICS,
  BOUNDARY_MOVED,
  type BoundaryCritic,
  boundaryEndedLine,
  CLARIFY_STOPPED,
  CRITIC_STARTED,
  CRITIQUE_SETTLED,
  FEEDBACK_WRITTEN,
  lineText,
  logLines,
  REENTRY_STOP,
  RUN_SUSPENDED,
  WORK_STARTED,
  WRITTEN_CRITIC_LEVEL,
} from '../values/index.ts';
import { ownerAnswerStop } from './live-ask-round.ts';
import { feedbackLines } from './note-feedback.ts';

type CriticLevel = 'hard' | 'balanced' | 'none';

const LIMIT_LINE = 'limit ';

export function sinceLastEntry(noteText: string | undefined): string[] {
  const texts = logLines(noteText).map(lineText);
  let start = 0;
  texts.forEach((text, index) => {
    if (text.startsWith(WORK_STARTED)) start = index;
  });
  return texts.slice(start);
}

export function hasLine(texts: readonly string[], prefix: string): boolean {
  return texts.some((text) => text.startsWith(prefix));
}

export function criticLevel(actor: Actor, noteText: string | undefined): CriticLevel {
  const written = WRITTEN_CRITIC_LEVEL.exec(noteText ?? '')?.[1];
  if (written === 'hard' || written === 'balanced' || written === 'none') return written;
  return ACTOR_CRITIC_LEVELS[actor];
}

function boundaryMoved(actor: Actor, noteText: string | undefined): boolean {
  return actor === ACTOR.architect && feedbackLines(noteText).some((line) => line.startsWith(BOUNDARY_MOVED));
}

export function dueBoundaryCritics(actor: Actor, noteText: string | undefined): BoundaryCritic[] {
  if (!boundaryMoved(actor, noteText)) return [];
  const texts = sinceLastEntry(noteText);
  return BOUNDARY_CRITICS.filter((critic) => !texts.includes(boundaryEndedLine(critic.name)));
}

function startsCritique(text: string): boolean {
  return text.startsWith(CRITIC_STARTED) || text.startsWith(BOUNDARY_CRITIC_STARTED) || text.startsWith(BOUNDARY_CRITIC_ENDED);
}

export function findingsSettled(noteText: string | undefined): boolean {
  const texts = sinceLastEntry(noteText);
  return hasLine(texts.slice(texts.findLastIndex(startsCritique) + 1), CRITIQUE_SETTLED);
}

export function reentryWaiting(actor: Actor, noteText: string | undefined): string | undefined {
  const decisive = logLines(noteText)
    .map(lineText)
    .filter((text) => text.startsWith(WORK_STARTED) || text.startsWith(LIMIT_LINE) || text.startsWith(RUN_SUSPENDED));
  const match = REENTRY_STOP.exec(decisive.at(-1) ?? '');
  return match?.[1] === actor ? match[2] : undefined;
}

export function clarifyAfterCritic(texts: readonly string[]): boolean {
  const critic = texts.findLastIndex((text) => text.startsWith(CRITIC_STARTED));
  return critic >= 0 && texts.slice(critic + 1).some((text) => text.startsWith(CLARIFY_STOPPED) || ownerAnswerStop(text));
}

export function feedbackAfterBoundaryCritics(actor: Actor, noteText: string | undefined): boolean {
  if (!boundaryMoved(actor, noteText)) return true;
  const texts = sinceLastEntry(noteText);
  const lastCritic = texts.findLastIndex((text) => text.startsWith(BOUNDARY_CRITIC_STARTED));
  return lastCritic < 0 || hasLine(texts.slice(lastCritic), FEEDBACK_WRITTEN);
}
