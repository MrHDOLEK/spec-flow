import type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from './human-questions.ts';

export type HumanRequest = {
  readonly kind: string;
  readonly subkind?: string | undefined;
  readonly text: string;
  readonly tags: readonly string[];
};

export type Answerer = { readonly kind: 'agent-assumes' } | { readonly kind: 'agent-lists' } | { readonly kind: 'human' };

export type PolicyFacts<Place> = {
  readonly step: string;
  readonly stepIndex: number;
  readonly place: Place;
  readonly humanRound: boolean;
};

export type AskedRequest =
  | { readonly kind: 'question'; readonly questions: readonly ShownQuestion[] }
  | { readonly kind: 'permission'; readonly permission: ShownPermission }
  | { readonly kind: 'words' };

export type AskedKind = AskedRequest['kind'];

export type AwayReason = 'timeout' | 'hangup' | 'no-terminal' | 'suspended';

export type Withdrawn = { kind: 'withdrawn' };

export type QuestionsOutcome = { kind: 'answered'; answers: ChosenAnswer[] } | { kind: 'away'; reason: AwayReason } | Withdrawn;

export type PermissionOutcome = { kind: PermissionAnswer } | { kind: 'away'; reason: AwayReason } | Withdrawn;

export type WordsOutcome = { kind: 'words'; words: string } | { kind: 'away'; reason: AwayReason };

export type RequestOutcome = QuestionsOutcome | PermissionOutcome | WordsOutcome;
