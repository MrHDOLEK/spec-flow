import type { RunStatus } from './run-status.ts';
import type { OpenPrompt, PromptAnswer, ViewEvent } from './view-events.ts';

export const LINE_TAKEN = 'taken';

export type RunRequestBody = { specId: string; kind: 'start' | 'resume'; auto?: boolean; autonomy?: string; answers?: Readonly<Record<string, string | boolean>> };

export type RunMeter = { owner: string; usedTokens: number; limitTokens: number };

export type RunRow = {
  specId: string;
  runId: string;
  status: RunStatus;
  step?: string;
  stop?: string;
  lastEventAt?: string;
  meters: RunMeter[];
  openPrompts: number;
};

export type AnswerResult = { kind: 'taken' } | { kind: 'answered-before' } | { kind: 'unknown-prompt' } | { kind: 'refused'; message: string };

export interface RemoteOwnerChannel {
  readonly specId: string;
  openPrompts(): OpenPrompt[];
  answer(promptId: string, answer: PromptAnswer): AnswerResult;
  tell(words: string): string;
  interrupt(owner: string): string;
  switchMode(): string;
  follow(listener: (event: ViewEvent) => void): () => void;
}
