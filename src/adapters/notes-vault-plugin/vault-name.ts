export function vaultNameOf(env: NodeJS.ProcessEnv, notesVault: string): string {
  return env.SPEC_VAULT || notesVault;
}
