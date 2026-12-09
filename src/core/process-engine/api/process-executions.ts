import type { AnswerResult, OpenPrompt, PromptAnswer, ViewEvent } from '../values/index.ts';

export type ProcessExecutions = {
  count(): number;
  prompts(key: string): OpenPrompt[];
  answer(key: string, promptId: string, answer: PromptAnswer): AnswerResult;
  tell(key: string, line: string): string;
  interrupt(key: string, asker: string): string;
  switchMode(key: string): string;
  follow(key: string, listener: (event: ViewEvent) => void): () => void;
};
