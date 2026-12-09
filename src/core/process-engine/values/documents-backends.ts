export const DOCUMENTS_BACKENDS = ['obsidian', 'folder'] as const;

export type DocumentsBackendKind = (typeof DOCUMENTS_BACKENDS)[number];
