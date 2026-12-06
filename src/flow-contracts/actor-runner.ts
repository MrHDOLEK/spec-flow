import type { ActorProfile } from './actor-profile.ts';
import type { ActorRole } from './actor-server.ts';

export const RUNNERS = ['claude-code', 'mastra-agent'] as const;
export type Runner = (typeof RUNNERS)[number];

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

export type TokenUsage = {
  uncachedInputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
};

export type RunnerEvent =
  | { kind: 'tool-call'; id: string; name: string; input: unknown; parentToolUseId?: string }
  | { kind: 'text'; text: string; parentToolUseId?: string }
  | { kind: 'usage'; usage: TokenUsage; model?: string; parentToolUseId?: string }
  | { kind: 'result'; sessionId: string; isError: boolean; costUsd?: number; windows: Record<string, number> };

export type RunnerStep = {
  owner: string;
  noteActor: string;
  role: ActorRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  profile: ActorProfile;
};

export type RunnerOutcome =
  | { kind: 'ended'; sessionId: string; text: string }
  | { kind: 'suspended'; sessionId: string; stop: string; detail: string; text: string }
  | { kind: 'failed'; sessionId: string; reason: string };

export interface ActorRunner {
  readonly runner: Runner;
  run(step: RunnerStep, event: (event: RunnerEvent) => void, signal: AbortSignal): Promise<RunnerOutcome>;
}
