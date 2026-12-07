import type { Describable } from '../descriptions/index.ts';
import type { CallVerdict, LaunchLevel, MachineFacts, ToolCall } from '../values/index.ts';

export interface PermissionMode extends Describable {
  readonly name: string;
  readonly rank: number;
  readonly launch: LaunchLevel;
  readonly userLayerOnly: boolean;
  narrow(call: ToolCall, verdict: CallVerdict): CallVerdict;
  refusal(machine: MachineFacts): string | undefined;
}
