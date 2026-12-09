export const DECISION_KINDS = ['scope', 'design', 'security', 'cost', 'irreversible', 'risk', 'plan', 'naming', 'context-hand-off'] as const;
export type DecisionKind = (typeof DECISION_KINDS)[number];

export const ALWAYS_WAITING_KINDS = ['risk'] as const satisfies readonly DecisionKind[];

export const DEFAULT_WAIT_FOR = ['scope', 'security', 'cost', 'irreversible'] as const satisfies readonly DecisionKind[];
