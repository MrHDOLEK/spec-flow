import type { CallHost } from '#engine/io';
import { type CallMoment, callQuestion, humanAllows, type ToolCall } from '#engine/values';
import type { Redactor } from '#lib/secret-redaction';
import { toolCallKindOf } from './tool-call-kinds.ts';

export function hostedCall(tool: string, input: Record<string, unknown>, moment: CallMoment): ToolCall {
  return { kind: toolCallKindOf(tool), name: tool, moment, input };
}

export async function humanAllowsCall(calls: CallHost, id: string, call: ToolCall, redactor: Pick<Redactor, 'redact'>): Promise<boolean> {
  return humanAllows(await calls.askHuman([callQuestion(id, call, redactor)]));
}
