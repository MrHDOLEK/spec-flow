export type VaultCommand = 'read' | 'create' | 'delete' | 'append' | 'search' | 'files' | 'folders';

export type VaultParams = Record<string, string | true>;

export type VaultCommands = {
  run(command: VaultCommand, params: VaultParams): Promise<string>;
};

export const NOTES_BACKENDS = ['obsidian', 'folder'] as const;
export type NotesBackendKind = (typeof NOTES_BACKENDS)[number];

export type NotesBackend = VaultCommands & { kind: NotesBackendKind };
