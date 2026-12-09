import type { RunnerAbilities } from '../io/index.ts';

export type TurnSkills = { readonly inRequest: readonly string[]; readonly asContext: readonly string[] };

const NONE: readonly string[] = [];

export function turnSkills(abilities: Pick<RunnerAbilities, 'loadsSkills'>, named: readonly string[]): TurnSkills {
  return abilities.loadsSkills ? { inRequest: named, asContext: NONE } : { inRequest: NONE, asContext: named };
}
