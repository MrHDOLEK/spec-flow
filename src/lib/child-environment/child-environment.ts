export type Environment = Record<string, string | undefined>;

export function childEnvironment(parent: Readonly<Environment>, allow: readonly string[] | undefined, strip: readonly string[]): Environment {
  const allowed = allow === undefined ? undefined : new Set(allow);
  const stripped = new Set(strip);
  return Object.fromEntries(Object.entries(parent).filter(([name]) => !stripped.has(name) && (allowed === undefined || allowed.has(name))));
}
