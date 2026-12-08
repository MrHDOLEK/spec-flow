export const DEFAULT_VAULT_NAME = 'Manager';

export function vaultNameOf(env: NodeJS.ProcessEnv): string {
  return env.SPEC_VAULT || DEFAULT_VAULT_NAME;
}
