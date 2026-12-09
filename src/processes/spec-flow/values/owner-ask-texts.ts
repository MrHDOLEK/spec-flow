import type { TurnRole } from '../../../core/process-engine/values/index.ts';

const ASK_THROUGH_ASK_OWNER = 'Ask through ask_owner, after the question is in ## Clarify';
export const ASK_IN_RESULT = 'Your step asks the owner nothing. Put the question in your result: the one who started you asks the owner.';
const ASK_AT_CLOSE_STOPPED = 'Close asks the owner nothing. Stop with close-stopped and name what the owner decides in the line.';
const ASK_IN_ENTRY = 'The post-mortem asks the owner nothing. Propose it as an action in your entry: the run asks each action at postmortem-actions.';

export const ASK_REFUSALS: Record<TurnRole, string> = {
  actor: ASK_THROUGH_ASK_OWNER,
  critic: ASK_IN_RESULT,
  slice: ASK_IN_RESULT,
  close: ASK_AT_CLOSE_STOPPED,
  postmortem: ASK_IN_ENTRY,
};

export const OWNER_AWAY = 'The owner is away. End your step.';
export const QUESTION_WITHDRAWN = 'The owner interrupted you. The question stays open in your ## Clarify.';
export const ASSUMED_WORDS = 'assumed — auto';

export function missingOwnerText(id: string, language: string): string {
  return `refused: ${id} has no ownerText. Give the question in ${language} as ownerText. The note keeps the record language only.`;
}

export function missingOwnerLabel(key: string, id: string, language: string): string {
  return `refused: option ${key} of ${id} has no ownerLabel. Give its label in ${language} as ownerLabel.`;
}

export function missingOwnerDescription(key: string, id: string, language: string): string {
  return `refused: option ${key} of ${id} has no ownerDescription. Give its description in ${language} as ownerDescription.`;
}

export function noOpenAnswer(id: string): string {
  return `refused: ${id} has no open **Answer:** — in your ## Clarify. Write the question there first.`;
}

export function assumedDecision(actor: string, id: string, key: string, today: string): string {
  return `${actor} ${id}: ${key}, ${ASSUMED_WORDS}, ${today}`;
}
