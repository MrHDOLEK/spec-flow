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
