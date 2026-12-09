import type { TurnRole } from '../../../core/process-engine/values/index.ts';

export type ProfileChoice = { actor: string; slice?: string };

export const ROLE_PROFILES: Readonly<Partial<Record<TurnRole, string>>> = { critic: 'critic', close: 'close', postmortem: 'postmortem' };

export const NAMED_REMOTES_ONLY: ReadonlySet<string> = new Set(['qa', 'critic']);

export const SLICE_PROFILE_ROLE: TurnRole = 'slice';
