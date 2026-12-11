import type { DocumentsBackendKind } from '#engine/values';

const OBSIDIAN_BACKEND: DocumentsBackendKind = 'obsidian';

export function backendChanged(specId: string, suspendedOn: DocumentsBackendKind, now: DocumentsBackendKind): string {
  return `${specId}: the run was suspended on the ${suspendedOn} notes backend, and notes.backend is now ${now}. Set it back with spec-run config set notes.backend ${suspendedOn}`;
}

export function notesFolderChanged(specId: string, suspendedIn: string, now: string, backend: DocumentsBackendKind): string {
  const places = backend === OBSIDIAN_BACKEND ? 'notes.folder or SPEC_VAULT_DIR' : 'notes.folder';
  return `${specId}: the run was suspended with its notes in ${suspendedIn}, and they are now in ${now}. Set ${places} back`;
}

export function vaultChanged(specId: string, suspendedOn: string, now: string): string {
  return `${specId}: the run was suspended on the vault ${suspendedOn}, and the vault is now ${now}. Set SPEC_VAULT or notes.vault back`;
}
