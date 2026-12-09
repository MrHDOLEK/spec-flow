import { VAULT_KEY_NAME } from '../../processes/spec-flow/values/index.ts';

export const STUDIO_TOKEN_NAME = 'SPEC_RUN_STUDIO_TOKEN';

export const FIXED_SECRET_NAMES = [VAULT_KEY_NAME, STUDIO_TOKEN_NAME];

type ActorKeys = { actors: Record<string, { credentials: { sshKey?: string | undefined } }> };

export function secretNames(configuration: ActorKeys): string[] {
  const keys = Object.values(configuration.actors).flatMap((actor) => (actor.credentials.sshKey ? [actor.credentials.sshKey] : []));
  return [...new Set([...FIXED_SECRET_NAMES, ...keys])];
}
