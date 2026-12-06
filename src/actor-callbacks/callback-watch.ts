import { type StreamEvent, toolCalls } from '../actor-stream/actor-stream.ts';

export type CallbackMiss = { tool: string; id: string };

type Block = { type?: unknown; tool_use_id?: unknown; is_error?: unknown };

function blocks(event: StreamEvent): Block[] {
  const message = event.message as { content?: unknown } | undefined;
  const content = message?.content;
  return Array.isArray(content) ? content.filter((block): block is Block => typeof block === 'object' && block !== null) : [];
}

export function missedLine(miss: CallbackMiss): string {
  return `callback missed: ${miss.tool} ${miss.id}`;
}

export class CallbackWatch {
  readonly #seen = new Set<string>();
  readonly #tools = new Map<string, string>();

  saw(id: string | undefined): void {
    if (id) this.#seen.add(id);
  }

  streamEvent(event: StreamEvent): CallbackMiss | undefined {
    if (event.type === 'assistant') {
      for (const call of toolCalls(event)) if (call.id) this.#tools.set(call.id, call.name);
      return undefined;
    }
    if (event.type !== 'user') return undefined;
    for (const block of blocks(event)) {
      if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string' || block.is_error === true) continue;
      if (!this.#seen.has(block.tool_use_id)) return { tool: this.#tools.get(block.tool_use_id) ?? 'unknown', id: block.tool_use_id };
    }
    return undefined;
  }
}
