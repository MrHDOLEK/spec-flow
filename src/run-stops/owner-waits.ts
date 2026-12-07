import { ALWAYS_WAITING_KINDS, DECISION_KINDS, DEFAULT_WAIT_FOR } from '../core/process-engine/values/index.ts';

const FLOOR_WORDS: readonly RegExp[] = [/\bmust not\b/i, /\bsecrets?\b/i, /\bpush(?:es|ed|ing)?\b/i, /\bpaid\b/i];

const KNOWN_KINDS: readonly string[] = DECISION_KINDS;
const FIXED_KINDS: readonly string[] = ALWAYS_WAITING_KINDS;

export type WaitingQuestion = { kind?: string | undefined; text: string };

function namesFloorWord(text: string): boolean {
  return FLOOR_WORDS.some((word) => word.test(text));
}

export function waitsForOwner(question: WaitingQuestion, waitFor: readonly string[] = DEFAULT_WAIT_FOR): boolean {
  const { kind } = question;
  if (kind === undefined || !KNOWN_KINDS.includes(kind)) return true;
  if (FIXED_KINDS.includes(kind) || waitFor.includes(kind)) return true;
  return namesFloorWord(question.text);
}
