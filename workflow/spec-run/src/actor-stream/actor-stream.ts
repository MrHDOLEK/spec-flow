export type StreamEvent = Record<string, unknown> & { type?: string; subtype?: string };

export type ToolCall = { id: string; name: string; input: unknown };

type ToolUse = { type: 'tool_use'; id?: unknown; name?: unknown; input?: unknown };

export function streamEvent(line: string): StreamEvent | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null ? (value as StreamEvent) : undefined;
  } catch {
    return undefined;
  }
}

function isToolUse(part: unknown): part is ToolUse {
  return typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'tool_use';
}

export function toolCalls(event: StreamEvent): ToolCall[] {
  if (event.type !== 'assistant') return [];
  const message = event.message as { content?: unknown } | undefined;
  const content = Array.isArray(message?.content) ? message.content : [];
  return content.filter(isToolUse).map((part) => ({
    id: typeof part.id === 'string' ? part.id : '',
    name: typeof part.name === 'string' ? part.name : 'unknown',
    input: part.input ?? {},
  }));
}
