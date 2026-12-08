import type { MastraModelConfig } from '@mastra/core/llm';

export type ScriptedPart = { text: string } | { tool: string; input: Record<string, unknown> };

export type ScriptedTurn = readonly ScriptedPart[] | (() => readonly ScriptedPart[]);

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

function scripted(turn: ScriptedTurn | undefined): readonly ScriptedPart[] {
  if (turn === undefined) return [{ text: 'done' }];
  return typeof turn === 'function' ? turn() : turn;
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
    doStream: async (options: { prompt: unknown }) => {
      prompts.push(options.prompt);
      const parts = streamParts(scripted(turns[at]), at, usage);
      at += 1;
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  };
  return { model: model as unknown as MastraModelConfig, prompts };
}
