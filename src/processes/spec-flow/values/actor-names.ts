export const ACTORS = ['analyst', 'researcher', 'architect', 'developer', 'qa'] as const;
export type Actor = (typeof ACTORS)[number];

export const OWN_SCOPE_ROLES: ReadonlySet<string> = new Set(['close', 'postmortem']);
