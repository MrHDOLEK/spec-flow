import type { TurnRole } from '../../../core/process-engine/values/index.ts';
import { NAMED_REMOTES_ONLY, type ProfileChoice, ROLE_PROFILES, SLICE_PROFILE_ROLE, type UrlTargets } from '../values/index.ts';

export type { ProfileChoice };

export type ChosenStep = { owner: string; noteActor: string; role: TurnRole };

export function profileChoice(step: ChosenStep): ProfileChoice {
  if (step.role === SLICE_PROFILE_ROLE) return { actor: step.noteActor, slice: step.owner };
  return { actor: ROLE_PROFILES[step.role] ?? step.noteActor };
}

export function urlTargetsOf(actor: string): UrlTargets {
  return NAMED_REMOTES_ONLY.has(actor) ? 'refuse' : 'ask';
}
