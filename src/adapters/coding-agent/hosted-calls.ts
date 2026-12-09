import type { CallHost } from '../../core/process-engine/io/index.ts';
import { type CallMoment, callQuestion, humanAllows, type ToolCall } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { toolCallKindOf } from './tool-call-kinds.ts';

export function hostedCall(tool: string, input: Record<string, unknown>, moment: CallMoment): ToolCall {
  return { kind: toolCallKindOf(tool), name: tool, moment, input };
}

export async function humanAllowsCall(calls: CallHost, id: string, call: ToolCall, redactor: Pick<Redactor, 'redact'>): Promise<boolean> {
  return humanAllows(await calls.askHuman([callQuestion(id, call, redactor)]));
}
