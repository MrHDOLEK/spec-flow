export type DocumentRead =
  | { readonly kind: 'found'; readonly text: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface Documents {
  read(path: string, marker?: string): Promise<DocumentRead>;
  writeSection(path: string, section: string, body: string): Promise<void>;
  append(path: string, line: string): Promise<void>;
}
