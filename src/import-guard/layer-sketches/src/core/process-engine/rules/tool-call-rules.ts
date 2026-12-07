import type { Describable } from '../descriptions/index.ts';
import type { CallVerdict, ToolCall } from '../values/index.ts';

export interface ToolCallRule<Facts> extends Describable {
  readonly name: string;
  judge(call: ToolCall, facts: Facts): CallVerdict | undefined;
}
