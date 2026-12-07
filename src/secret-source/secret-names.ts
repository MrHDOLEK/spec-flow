import { VAULT_KEY_NAME } from '../core/process-engine/values/index.ts';
import type { RunConfiguration } from '../run-configuration/configuration-schema.ts';

export const STUDIO_TOKEN_NAME = 'SPEC_RUN_STUDIO_TOKEN';

export const FIXED_SECRET_NAMES = [VAULT_KEY_NAME, STUDIO_TOKEN_NAME];

export function secretNames(configuration: RunConfiguration): string[] {
  const keys = Object.values(configuration.actors).flatMap((actor) => (actor.credentials.sshKey ? [actor.credentials.sshKey] : []));
  return [...new Set([...FIXED_SECRET_NAMES, ...keys])];
}
