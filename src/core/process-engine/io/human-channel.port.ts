import type { ChosenAnswer, ModeName, PermissionAnswer, ProgramState, ShownPermission, ShownQuestion, TranscriptEvent } from '../values/index.ts';

export type HumanControls = { interrupt(asker: string): string; switchMode(): string };

export type IdleLine = (line: string) => void;

export interface HumanChannel {
  readonly present: boolean;
  readonly questionMinutes?: number;
  choose(question: ShownQuestion, signal: AbortSignal, asker?: string): Promise<ChosenAnswer>;
  allowOrDeny(permission: ShownPermission, minutes: number, signal: AbortSignal, asker?: string): Promise<PermissionAnswer>;
  words?(asker: string, signal: AbortSignal): Promise<string>;
  control?(controls: HumanControls): void;
  showMode?(mode: ModeName): void;
  showState?(state: ProgramState): void;
  showDone?(agentKey: string): void;
  showPaneOpened?(agentKey: string): void;
  showSideTurn?(busy: boolean): void;
  showTitle?(text: string): void;
  close(): void;
  listen?(idle: IdleLine): void;
  print?(line: string): void;
  transcript?(event: TranscriptEvent): void;
  hold?(): void;
  release?(): void;
}
