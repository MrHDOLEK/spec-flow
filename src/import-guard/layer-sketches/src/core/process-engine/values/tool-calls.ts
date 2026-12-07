export type ToolCallKind = 'read' | 'write' | 'shell' | 'fetch' | 'agent-tool' | 'other';

export type CallMoment = 'before-call' | 'runner-asks';

export type ToolCall = {
  readonly kind: ToolCallKind;
  readonly name: string;
  readonly moment: CallMoment;
  readonly input: Readonly<Record<string, unknown>>;
};

export type CallVerdict =
  | { readonly kind: 'refuse'; readonly reason: string }
  | { readonly kind: 'ask'; readonly source: 'rule' | 'unlisted'; readonly reason: string }
  | { readonly kind: 'pass' }
  | { readonly kind: 'defer' };

export type CallFacts = {
  readonly realPath: string | undefined;
  readonly fileExists: boolean;
  readonly commitCheck: 'passed' | 'refused' | undefined;
};
