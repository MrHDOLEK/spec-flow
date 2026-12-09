import type { RowStatus } from './row-status.ts';
import type { OpenPrompt, PromptAnswer, ViewEvent } from './view-events.ts';

export const LINE_TAKEN = 'taken';

export type StartRequestBody = { subject: string; kind: 'start' | 'resume'; auto?: boolean; autonomy?: string; answers?: Readonly<Record<string, string | boolean>> };

export type AgentMeter = { agentKey: string; usedTokens: number; limitTokens: number };

export type HostedRow = {
  subject: string;
  rowId: string;
  status: RowStatus;
  step?: string;
  stop?: string;
  lastEventAt?: string;
  meters: AgentMeter[];
  openPrompts: number;
};

export type AnswerResult = { kind: 'taken' } | { kind: 'answered-before' } | { kind: 'unknown-prompt' } | { kind: 'refused'; message: string };

export interface RemoteHumanChannel {
  readonly subject: string;
  openPrompts(): OpenPrompt[];
  answer(promptId: string, answer: PromptAnswer): AnswerResult;
  tell(words: string): string;
  interrupt(owner: string): string;
  switchMode(): string;
  follow(listener: (event: ViewEvent) => void): () => void;
}
