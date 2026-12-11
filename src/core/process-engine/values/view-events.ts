import type { ModeName } from './permission-modes.ts';
import type { ChosenAnswer, PermissionAnswer, ShownPermission, ShownQuestion } from './human-questions.ts';

export type ViewRow = {
  agentKey: string;
  subject?: string;
  stage: string;
  lane?: string;
  step: string;
  usedTokens?: number;
  limitTokens?: number;
  costUsd?: number;
  lastEventAt?: Date;
};

export type OpenPrompt =
  | { id: string; subject: string; agentKey: string; kind: 'question'; questions: ShownQuestion[] }
  | { id: string; subject: string; agentKey: string; kind: 'permission'; permission: ShownPermission; minutes: number }
  | { id: string; subject: string; agentKey: string; kind: 'words' };

export type PromptAnswer =
  | { kind: 'question'; answers: ChosenAnswer[] }
  | { kind: 'permission'; answer: PermissionAnswer }
  | { kind: 'words'; words: string };

export type TranscriptEvent =
  | { kind: 'text-delta'; agentKey: string; delta: string }
  | { kind: 'text'; agentKey: string; text: string; plain?: boolean }
  | { kind: 'tool-call'; agentKey: string; id: string; name: string; shortForm: string; parent?: string }
  | { kind: 'tool-result'; agentKey: string; id: string; ok: boolean; shortForm: string };

export type ViewEvent =
  | TranscriptEvent
  | { kind: 'row'; row: ViewRow }
  | { kind: 'row-ended'; agentKey: string }
  | { kind: 'line'; line: string }
  | { kind: 'prompt'; prompt: OpenPrompt }
  | { kind: 'prompt-closed'; id: string }
  | { kind: 'mode'; mode: ModeName }
  | { kind: 'done'; agentKey: string }
  | { kind: 'pane-opened'; agentKey: string }
  | { kind: 'side-turn'; busy: boolean }
  | { kind: 'title'; text: string };
