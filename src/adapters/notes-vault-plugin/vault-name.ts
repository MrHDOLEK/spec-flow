import { DEFAULT_VAULT_NAME } from '#processes/spec-flow/values';

export function vaultNameOf(env: NodeJS.ProcessEnv): string {
  return env.SPEC_VAULT || DEFAULT_VAULT_NAME;
}
