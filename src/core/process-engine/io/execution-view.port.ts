import type { ProgramState, PromptAnswer, ViewEvent } from '../values/index.ts';

export interface ViewPrompts {
  answer(promptId: string, answer: PromptAnswer): void;
  idleLine(line: string): void;
  interrupt?(asker: string): void;
  switchMode?(): void;
}

export interface ExecutionView {
  show(event: ViewEvent): void;
  showState?(state: ProgramState): void;
  close(): void;
}

export type ExecutionViewFactory = (prompts: ViewPrompts) => ExecutionView;
