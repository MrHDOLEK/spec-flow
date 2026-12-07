export const SANDBOX_KINDS = ['local', 'docker'] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];
