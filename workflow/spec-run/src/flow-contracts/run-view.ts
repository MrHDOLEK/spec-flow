import type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from './owner-questions.ts';

export type ViewRow = {
  owner: string;
  actor: string;
  slice?: string;
  step: string;
  usedTokens?: number;
  limitTokens?: number;
  costUsd?: number;
  lastEventAt?: Date;
};

export type OpenPrompt =
  | { id: string; specId: string; owner: string; kind: 'question'; questions: ShownQuestion[] }
  | { id: string; specId: string; owner: string; kind: 'permission'; permission: ShownPermission; minutes: number };

export type PromptAnswer = { kind: 'question'; answers: ChosenAnswer[] } | { kind: 'permission'; answer: PermissionAnswer };

export type ViewEvent =
  | { kind: 'row'; row: ViewRow }
  | { kind: 'row-ended'; owner: string }
  | { kind: 'line'; line: string }
  | { kind: 'prompt'; prompt: OpenPrompt }
  | { kind: 'prompt-closed'; id: string };

export interface ViewPrompts {
  answer(promptId: string, answer: PromptAnswer): void;
  ownerLine(line: string): void;
}

export interface RunView {
  show(event: ViewEvent): void;
  close(): void;
}

export type RunViewFactory = (prompts: ViewPrompts) => RunView;
