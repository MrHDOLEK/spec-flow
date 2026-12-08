import type { MastraModelConfig } from '@mastra/core/llm';

export type ScriptedPart = { text: string } | { tool: string; input: Record<string, unknown> };

export type ScriptedTurn = readonly ScriptedPart[] | (() => readonly ScriptedPart[]) | 'holds' | 'breaks';

export type StandInUsage = { inputTokens: number; outputTokens: number; totalTokens: number; cachedInputTokens?: number };

export type StandInModel = { model: MastraModelConfig; prompts: unknown[] };

const TURN_USAGE: StandInUsage = { inputTokens: 10, outputTokens: 2, totalTokens: 12 };

function streamParts(turn: readonly ScriptedPart[], at: number, usage: StandInUsage): unknown[] {
  const parts = turn.flatMap((part, index): unknown[] =>
    'text' in part
      ? [
          { type: 'text-start', id: `text-${at}-${index}` },
          { type: 'text-delta', id: `text-${at}-${index}`, delta: part.text },
          { type: 'text-end', id: `text-${at}-${index}` },
        ]
      : [{ type: 'tool-call', toolCallId: `call-${at}-${index}`, toolName: part.tool, input: JSON.stringify(part.input) }],
  );
  const calls = turn.some((part) => 'tool' in part);
  return [{ type: 'stream-start', warnings: [] }, ...parts, { type: 'finish', finishReason: calls ? 'tool-calls' : 'stop', usage }];
}

type StreamOptions = { prompt: unknown; abortSignal?: AbortSignal };

function scripted(turn: Exclude<ScriptedTurn, 'holds' | 'breaks'> | undefined): readonly ScriptedPart[] {
  if (turn === undefined) return [{ text: 'done' }];
  return typeof turn === 'function' ? turn() : turn;
}

function heldStream(signal: AbortSignal | undefined): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue({ type: 'stream-start', warnings: [] });
      signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  });
}

function scriptedStream(parts: readonly unknown[]): ReadableStream<unknown> {
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  });
}

export function standInModel(turns: readonly ScriptedTurn[], usage: StandInUsage = TURN_USAGE): StandInModel {
  const prompts: unknown[] = [];
  let at = 0;
  const model = {
    specificationVersion: 'v2',
    provider: 'stand-in',
    modelId: 'stand-in',
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error('the stand-in model only streams');
    },
    doStream: async (options: StreamOptions) => {
      prompts.push(options.prompt);
      const turn = turns[at];
      if (turn === 'breaks') throw new Error('the stand-in model broke');
      at += 1;
      if (turn === 'holds') return { stream: heldStream(options.abortSignal) };
      return { stream: scriptedStream(streamParts(scripted(turn), at - 1, usage)) };
    },
  };
  return { model: model as unknown as MastraModelConfig, prompts };
}
