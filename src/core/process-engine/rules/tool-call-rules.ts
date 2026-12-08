import type { Describable } from '../descriptions/index.ts';
import type { ToolCall } from '../values/index.ts';

export type RuleVerdict = { readonly kind: 'refuse'; readonly reason: string } | { readonly kind: 'ask'; readonly source: 'rule' } | { readonly kind: 'pass' };

export interface ToolCallRule<Facts> extends Describable {
  readonly name: string;
  judge(call: ToolCall, facts: Facts): RuleVerdict | undefined;
}
