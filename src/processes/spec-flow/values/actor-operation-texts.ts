import { escapeRegex } from '../../../lib/regex-literal/index.ts';

const HAND_OFF_ROLES: ReadonlySet<string> = new Set(['actor', 'slice']);
const READING_ROLES: ReadonlySet<string> = new Set(['critic', 'slice']);
const SLICE_ROLE = 'slice';
const QUESTION_REVIEW_STEP = 'final-review';
const OPEN_ANSWER = /^\*\*Answer:\*\* —\s*$/;
const ANSWER_LEAD = '**Answer:**';

export const KNOWLEDGE_WRITER = 'close';
export const POSTMORTEM_ACTIONS_STOP = 'postmortem-actions';
export const FINAL_REVIEW_STOP = 'final-review';
export const POSTMORTEM_ACTION = /^- \[ \] (A\d+) — (.+)$/;
export const ANSWERED = 'ok';

export const ACTOR_REFUSALS = {
  badRecommendation: (id: string, key: string) => `refused: ${id} recommends ${key}, which is none of its option keys`,
  noClarify: (actor: string) => `refused: ${actor} has no ## Clarify to ask from`,
  unasked: (ids: readonly string[]) => `refused: no **Answer:** — under ${ids.join(', ')} in your ## Clarify. Write each question there first`,
  noActionLines: 'refused: postmortem-actions carries the whole entry as entry, with its - [ ] A<n> — action lines',
  noEntryHeading: 'refused: postmortem-actions carries the whole entry, headed ## <date> — <ID>, as references/postmortem.md shows',
  notKnowledgeWriter: 'refused: only close writes the knowledge page',
  notFinalReviewer: "refused: only qa, or the analyst of a question spec at the run's final-review step, writes the final review",
  noFinalReview: "refused: the run's answer policy has no final review",
  noHandOff: 'refused: this session has no hand-off',
};

export function writesHandOffAs(role: string | undefined): boolean {
  return role !== undefined && HAND_OFF_ROLES.has(role);
}

export function readsOnly(role: string | undefined): boolean {
  return role !== undefined && READING_ROLES.has(role);
}

export function isSliceRole(role: string | undefined): boolean {
  return role === SLICE_ROLE;
}

export function writesFinalReviewAt(actor: string, step: string): boolean {
  return actor === 'qa' || (actor === 'analyst' && step === QUESTION_REVIEW_STEP);
}

export function alignedText(count: number): string {
  return `aligned: ${count} ${count === 1 ? 'table' : 'tables'}`;
}

export function unaskedIds(clarify: string, ids: string[]): string[] {
  const lines = clarify.split('\n');
  return ids.filter((id) => {
    const named = new RegExp(`(^|[^A-Za-z0-9-])${escapeRegex(id)}([^A-Za-z0-9-]|$)`);
    const at = lines.findIndex((line) => named.test(line));
    if (at < 0) return true;
    const answer = lines.slice(at + 1).find((line) => line.startsWith(ANSWER_LEAD));
    return answer === undefined || !OPEN_ANSWER.test(answer);
  });
}
