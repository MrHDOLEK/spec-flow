import type {
  AgentProfile,
  TurnRole,
  AskedQuestion,
  AskHumanResult,
  CallVerdict,
  LaunchLevel,
  Runner,
  RunnerEvent,
  SessionStart,
  ToolCall,
  TurnEnd,
} from '../values/index.ts';
import type { SpanParent } from './span-parent.port.ts';

export type RunnerStep = {
  agentKey: string;
  stage: string;
  role: TurnRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  profile: AgentProfile;
};

export type RunnerOutcome =
  | { kind: 'ended'; sessionId: string; text: string }
  | { kind: 'suspended'; sessionId: string; stop: string; detail: string; text: string }
  | { kind: 'failed'; sessionId: string; reason: string };

export interface StepRunner {
  readonly runner: Runner;
  run(step: RunnerStep, event: (event: RunnerEvent) => void, signal: AbortSignal): Promise<RunnerOutcome>;
}

export type RunnerAbilities = {
  readonly holdsEndUntilRecorded: boolean;
  readonly rewritesToolInput: boolean;
  readonly resumesSessions: boolean;
  readonly writesFiles: boolean;
  readonly judgesCalls: boolean;
  readonly loadsSkills: boolean;
};

export type TurnRequest = {
  readonly step: string;
  readonly cwd: string;
  readonly prompt: string;
  readonly profile: AgentProfile;
  readonly launch: LaunchLevel;
  readonly skills: readonly string[];
  readonly start: SessionStart;
  readonly session?: string | undefined;
  readonly spanParent?: SpanParent | undefined;
};

export interface TurnHost {
  sessionStarted(session: string): void;
  appendClaimed(document: string, line: string): Promise<void>;
  askHuman(questions: readonly AskedQuestion[]): Promise<AskHumanResult>;
  decideCall(call: ToolCall): Promise<CallVerdict>;
  stopRequested(stop: string, line: string, entry?: string): Promise<string>;
  handOff(text: string): Promise<string>;
}

export type CallHost = Pick<TurnHost, 'decideCall' | 'askHuman'>;

export interface AgentRunner {
  readonly abilities: RunnerAbilities;
  start(request: TurnRequest, host: TurnHost, signal: AbortSignal): Promise<TurnEnd>;
}

export type RunnerVerdict = { readonly kind: 'ok' } | { readonly kind: 'warning'; readonly message: string } | { readonly kind: 'refused'; readonly message: string };

export interface RunnerCheck {
  check(): Promise<RunnerVerdict>;
}

export type RunnerParts = { readonly runner: AgentRunner; readonly check: RunnerCheck };
