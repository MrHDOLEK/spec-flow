import type { AgentStepSettings, CallVerdict, ContextPart, HumanRequestDraft, LaunchLevel, ToolCall, TurnEnd } from '../values/index.ts';
import type { PartFactory } from './part-factory.ts';

export type RunnerAbilities = {
  readonly holdsEndUntilRecorded: boolean;
  readonly rewritesToolInput: boolean;
  readonly resumesSessions: boolean;
  readonly writesFiles: boolean;
  readonly judgesCalls: boolean;
  readonly loadsSkills: boolean;
};

export type TurnRequest = {
  readonly step: AgentStepSettings;
  readonly level: LaunchLevel;
  readonly skills: readonly string[];
  readonly context: readonly ContextPart[];
  readonly session: string | undefined;
};

export interface TurnHost {
  sessionStarted(session: string): void;
  appendClaimed(line: string): Promise<void>;
  askHuman(request: HumanRequestDraft): Promise<string>;
  decideCall(call: ToolCall): CallVerdict;
  stopRequested(): boolean;
  handOff(text: string): Promise<void>;
}

export interface AgentRunner {
  readonly abilities: RunnerAbilities;
  start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd>;
}

export type AgentRunnerFactory = PartFactory<AgentRunner>;
