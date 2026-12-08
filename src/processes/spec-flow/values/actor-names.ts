export const ACTORS = ['analyst', 'researcher', 'architect', 'developer', 'qa'] as const;
export type Actor = (typeof ACTORS)[number];
