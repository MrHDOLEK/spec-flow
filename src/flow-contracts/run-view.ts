import type { PermissionMode } from './permission-modes.ts';
import type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from './owner-questions.ts';

export type ViewRow = {
  owner: string;
  specId?: string;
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
  | { id: string; specId: string; owner: string; kind: 'permission'; permission: ShownPermission; minutes: number }
  | { id: string; specId: string; owner: string; kind: 'words' };

export type PromptAnswer =
  | { kind: 'question'; answers: ChosenAnswer[] }
  | { kind: 'permission'; answer: PermissionAnswer }
  | { kind: 'words'; words: string };

export type TranscriptEvent =
  | { kind: 'text-delta'; owner: string; delta: string }
  | { kind: 'text'; owner: string; text: string; plain?: boolean }
  | { kind: 'tool-call'; owner: string; id: string; name: string; summary: string; parent?: string }
  | { kind: 'tool-result'; owner: string; id: string; ok: boolean; summary: string };

export type ViewEvent =
  | TranscriptEvent
  | { kind: 'row'; row: ViewRow }
  | { kind: 'row-ended'; owner: string }
  | { kind: 'line'; line: string }
  | { kind: 'prompt'; prompt: OpenPrompt }
  | { kind: 'prompt-closed'; id: string }
  | { kind: 'mode'; mode: PermissionMode };

export interface ViewPrompts {
  answer(promptId: string, answer: PromptAnswer): void;
  ownerLine(line: string): void;
  interrupt?(owner: string): void;
  switchMode?(): void;
}

export interface RunView {
  show(event: ViewEvent): void;
  close(): void;
}

export type RunViewFactory = (prompts: ViewPrompts) => RunView;
