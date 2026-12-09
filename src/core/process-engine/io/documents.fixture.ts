import type { DocumentCommand, DocumentParams, Documents } from './documents.port.ts';

const TRAILING_NEWLINES = /\n+$/;

function holds(content: string, marker: RegExp): boolean {
  return new RegExp(marker.source, marker.flags.includes('m') ? marker.flags : `${marker.flags}m`).test(content);
}

export class MemoryDocuments implements Documents {
  folderOnDisk: string | undefined = undefined;
  readonly #pages = new Map<string, string>();

  constructor(pages: Readonly<Record<string, string>> = {}) {
    for (const [path, text] of Object.entries(pages)) this.#pages.set(path, text.replace(TRAILING_NEWLINES, ''));
  }

  async run(command: DocumentCommand, params: DocumentParams): Promise<string> {
    const path = String(params.path ?? '');
    if (command === 'read') return this.#pages.get(path) ?? `Error: File "${path}" not found.`;
    if (command === 'create') {
      this.#pages.set(path, String(params.content ?? '').replace(TRAILING_NEWLINES, ''));
      return `Created: ${path}`;
    }
    if (command === 'append') {
      this.#pages.set(path, `${this.#pages.get(path) ?? ''}${String(params.content ?? '')}`.replace(TRAILING_NEWLINES, ''));
      return `Appended: ${path}`;
    }
    if (command === 'delete') return this.#pages.delete(path) ? `Moved to trash: ${path}` : `Error: File "${path}" not found.`;
    if (command === 'files') return [...this.#pages.keys()].sort().join('\n');
    if (command === 'folders') return [...new Set([...this.#pages.keys()].map((page) => page.split('/').slice(0, -1).join('/')))].sort().join('\n');
    const query = String(params.query ?? '').toLowerCase();
    return [...this.#pages].filter(([, text]) => text.toLowerCase().includes(query)).map(([page]) => page).sort().join('\n');
  }

  async read(path: string, marker: RegExp): Promise<string> {
    const content = await this.run('read', { path });
    if (holds(content, marker)) return content;
    throw new Error(`read of ${path} lacks '${marker.source}'`);
  }

  async write(path: string, content: string, marker: RegExp): Promise<void> {
    const body = content.replace(TRAILING_NEWLINES, '');
    if (!body || !holds(body, marker)) throw new Error(`new content for ${path} lacks '${marker.source}': nothing written`);
    await this.run('create', { path, content: body, overwrite: true });
  }
}
