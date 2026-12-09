export const SANDBOX_KINDS = ['local', 'docker', 'host'] as const;
export type SandboxKind = (typeof SANDBOX_KINDS)[number];

export const MACHINE_SANDBOX_KINDS = ['local', 'host'] as const;
export type MachineSandboxKind = (typeof MACHINE_SANDBOX_KINDS)[number];

export type SandboxKindOrigin = 'profile' | 'machine';
