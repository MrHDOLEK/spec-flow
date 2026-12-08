export type DocumentCommand = 'read' | 'create' | 'delete' | 'append' | 'search' | 'files' | 'folders';

export type DocumentParams = Record<string, string | true>;

export type DocumentCommands = {
  run(command: DocumentCommand, params: DocumentParams): Promise<string>;
};

export type Documents = DocumentCommands & {
  folderOnDisk: string | undefined;
  read(path: string, marker: RegExp): Promise<string>;
  write(path: string, content: string, marker: RegExp): Promise<void>;
};

export const NOTES_BACKENDS = ['obsidian', 'folder'] as const;
export type NotesBackendKind = (typeof NOTES_BACKENDS)[number];

export type NotesBackend = DocumentCommands & { kind: NotesBackendKind };

const MISSING_DOCUMENT = /^Error: .*not found/m;
const TRAILING_NEWLINES = /\n+$/;

export function notFound(answer: string): boolean {
  return MISSING_DOCUMENT.test(answer);
}

export function withoutTrailingNewlines(text: string): string {
  return text.replace(TRAILING_NEWLINES, '');
}
