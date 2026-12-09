import type { DocumentsBackendKind } from '../../../core/process-engine/values/index.ts';

export function backendChanged(specId: string, suspendedOn: DocumentsBackendKind, now: DocumentsBackendKind): string {
  return `${specId}: the run was suspended on the ${suspendedOn} notes backend, and notes.backend is now ${now}. Set it back with spec-run config set notes.backend ${suspendedOn}`;
}

export function notesFolderChanged(specId: string, suspendedIn: string, now: string): string {
  return `${specId}: the run was suspended with its notes in ${suspendedIn}, and they are now in ${now}. Set notes.folder or SPEC_VAULT_DIR back`;
}

export function vaultChanged(specId: string, suspendedOn: string, now: string): string {
  return `${specId}: the run was suspended on the vault ${suspendedOn}, and the vault is now ${now}. Set SPEC_VAULT or notes.vault back`;
}
