import type { PromptAnswer, ViewEvent } from '../values/index.ts';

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
