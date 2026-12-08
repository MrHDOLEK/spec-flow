import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { type Client, createClient, type InStatement } from '@libsql/client';
import type { Language } from '../../core/process-engine/values/index.ts';
import { noteFacts, noteLinks } from './note-facts.ts';
import { errorText } from '../../lib/error-text/index.ts';
import { Pipeline } from '../../lib/pipeline/index.ts';

export const NOTES_INDEX_FILE = 'notes-index.db';
export const BUSY_TIMEOUT_MS = 5000;
export const INDEX_STALE = 'index stale: ';

const FOLDED_LETTERS: ReadonlyArray<readonly [string, string]> = [
  ['ł', 'l'],
  ['Ł', 'L'],
];
const FOLDING = FOLDED_LETTERS.map(([from, to]) => `${from}>${to}`).join(' ');
const LIKE_WILDCARD = /[%_]/;

export class NotesIndexFailure extends Error {}

export function folded(text: string): string {
  return FOLDED_LETTERS.reduce((result, [from, to]) => result.replaceAll(from, to), text);
}

function foldedColumn(column: string): string {
  return FOLDED_LETTERS.reduce((result, [from, to]) => `replace(${result}, '${from}', '${to}')`, column);
}

const TOKENIZERS: Record<Language, string> = {
  en: 'porter unicode61',
  pl: 'unicode61 remove_diacritics 2',
};

const SCHEMA = (tokenizer: string): string[] => [
  'CREATE TABLE IF NOT EXISTS index_facts (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS note (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    mtime TEXT NOT NULL,
    size INTEGER NOT NULL,
    kind TEXT NOT NULL,
    ticket TEXT,
    actor TEXT,
    body TEXT NOT NULL
  )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS note_words USING fts5(body, content='note', content_rowid='id', tokenize='${tokenizer}')`,
  "CREATE VIRTUAL TABLE IF NOT EXISTS note_text USING fts5(body, content='note', content_rowid='id', tokenize='trigram', detail='none')",
  'CREATE TABLE IF NOT EXISTS note_link (from_path TEXT NOT NULL, to_name TEXT NOT NULL, kind TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS note_link_from ON note_link (from_path)',
  `CREATE TRIGGER IF NOT EXISTS note_added AFTER INSERT ON note BEGIN
    INSERT INTO note_words (rowid, body) VALUES (new.id, ${foldedColumn('new.body')});
    INSERT INTO note_text (rowid, body) VALUES (new.id, new.body);
  END`,
  `CREATE TRIGGER IF NOT EXISTS note_removed AFTER DELETE ON note BEGIN
    INSERT INTO note_words (note_words, rowid, body) VALUES ('delete', old.id, ${foldedColumn('old.body')});
    INSERT INTO note_text (note_text, rowid, body) VALUES ('delete', old.id, old.body);
  END`,
];

const DROPPED = [
  'DROP TRIGGER IF EXISTS note_added',
  'DROP TRIGGER IF EXISTS note_removed',
  'DROP TABLE IF EXISTS note_words',
  'DROP TABLE IF EXISTS note_text',
  'DROP TABLE IF EXISTS note_link',
  'DROP TABLE IF EXISTS note',
  'DROP TABLE IF EXISTS index_facts',
];

export type NotesIndexOptions = {
  file: string;
  root: string;
  language: Language;
  stale?(line: string): void;
};

export type RankedNote = { path: string; snippet: string };

export type ConnectionSettings = { journalMode: string; busyTimeout: number };

type FileStamp = { mtime: string; size: number };

type IndexedRows = { readonly client: Client; readonly indexed: Map<string, string> };

type IndexChanges = { readonly client: Client; readonly statements: InStatement[]; readonly count: number };

export function notesIndexFile(home: string): string {
  return join(home, '.local', 'state', 'spec-run', NOTES_INDEX_FILE);
}

function visibleEntries(folder: string): string[] {
  try {
    return readdirSync(folder).filter((name) => !name.startsWith('.'));
  } catch {
    return [];
  }
}

function markdownFiles(root: string, folder: string = root): string[] {
  return visibleEntries(folder).flatMap((name) => {
    const path = join(folder, name);
    let stats: ReturnType<typeof statSync>;
    try {
      stats = statSync(path);
    } catch {
      return [];
    }
    if (stats.isDirectory()) return markdownFiles(root, path);
    return stats.isFile() && name.endsWith('.md') ? [relative(root, path)] : [];
  });
}

function stampOf(file: string): FileStamp | undefined {
  try {
    const stats = statSync(file, { bigint: true });
    return stats.isFile() ? { mtime: stats.mtimeNs.toString(), size: Number(stats.size) } : undefined;
  } catch {
    return undefined;
  }
}

function inodeOf(file: string): bigint | undefined {
  try {
    return statSync(file, { bigint: true }).ino;
  } catch {
    return undefined;
  }
}

function likeEscaped(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export function matchQuery(words: string[]): string {
  return words
    .map((word) => {
      const prefix = word.endsWith('*');
      const plain = folded(prefix ? word.slice(0, -1) : word).trim();
      return plain ? `"${plain.replace(/"/g, '""')}"${prefix ? '*' : ''}` : '';
    })
    .filter((term) => term !== '')
    .join(' ');
}

export type MatchingStatement = { sql: string; args: string[] };

export function matchingStatement(words: string[], folder: string): MatchingStatement {
  const conditions: string[] = [];
  const args: string[] = [];
  for (const word of words) {
    if (LIKE_WILDCARD.test(word)) {
      conditions.push("note_text.body LIKE ? ESCAPE '\\'");
      args.push(`%${likeEscaped(word)}%`);
    } else {
      conditions.push('note_text.body LIKE ?');
      args.push(`%${word}%`);
    }
  }
  if (folder) {
    conditions.push("note.path LIKE ? ESCAPE '\\'");
    args.push(`${likeEscaped(folder)}/%`);
  }
  return {
    sql: `SELECT note.path FROM note_text JOIN note ON note.id = note_text.rowid WHERE ${conditions.join(' AND ')} ORDER BY note.path`,
    args,
  };
}

function reasonOf(error: unknown): string {
  return errorText(error).split('\n')[0] ?? 'unknown';
}

export class NotesIndex {
  readonly #options: NotesIndexOptions;
  #client: Client | undefined;
  #inode: bigint | undefined;
  #ready: Promise<Client> | undefined;

  constructor(options: NotesIndexOptions) {
    this.#options = options;
  }

  get tokenizer(): string {
    return TOKENIZERS[this.#options.language];
  }

  async #open(): Promise<Client> {
    mkdirSync(dirname(this.#options.file), { recursive: true });
    const client = createClient({ url: `file:${this.#options.file}`, concurrency: 1 });
    try {
      await client.execute(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
      await client.execute('PRAGMA journal_mode = WAL');
      const facts = await client.batch(
        [
          'CREATE TABLE IF NOT EXISTS index_facts (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
          "SELECT name, value FROM index_facts WHERE name IN ('tokenizer', 'folding', 'root')",
        ],
        'write',
      );
      const known = new Map((facts[1]?.rows ?? []).map((row) => [String(row.name), String(row.value)]));
      const fresh =
        known.get('tokenizer') === this.tokenizer && known.get('folding') === FOLDING && known.get('root') === this.#options.root;
      await client.batch(
        [
          ...(fresh ? [] : DROPPED),
          ...SCHEMA(this.tokenizer),
          { sql: "INSERT OR REPLACE INTO index_facts (name, value) VALUES ('tokenizer', ?)", args: [this.tokenizer] },
          { sql: "INSERT OR REPLACE INTO index_facts (name, value) VALUES ('folding', ?)", args: [FOLDING] },
          { sql: "INSERT OR REPLACE INTO index_facts (name, value) VALUES ('root', ?)", args: [this.#options.root] },
        ],
        'write',
      );
    } catch (error) {
      client.close();
      throw error;
    }
    this.#inode = inodeOf(this.#options.file);
    this.#client = client;
    return client;
  }

  async #connection(): Promise<Client> {
    if (this.#client && inodeOf(this.#options.file) !== this.#inode) this.close();
    if (this.#client) return this.#client;
    this.#ready ??= this.#open().finally(() => {
      this.#ready = undefined;
    });
    return this.#ready;
  }

  close(): void {
    this.#client?.close();
    this.#client = undefined;
    this.#inode = undefined;
  }

  drop(): void {
    this.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${this.#options.file}${suffix}`, { force: true });
  }

  #stale(error: unknown): void {
    try {
      this.drop();
    } catch {
      this.close();
    }
    this.#options.stale?.(`${INDEX_STALE}${reasonOf(error)}`);
  }

  #rowStatements(path: string, stamp: FileStamp, body: string): InStatement[] {
    const facts = noteFacts(path);
    return [
      { sql: 'DELETE FROM note WHERE path = ?', args: [path] },
      { sql: 'DELETE FROM note_link WHERE from_path = ?', args: [path] },
      {
        sql: 'INSERT INTO note (path, mtime, size, kind, ticket, actor, body) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [path, stamp.mtime, stamp.size, facts.kind, facts.ticket, facts.actor, body],
      },
      ...noteLinks(body).map((link) => ({
        sql: 'INSERT INTO note_link (from_path, to_name, kind) VALUES (?, ?, ?)',
        args: [path, link.toName, link.kind],
      })),
    ];
  }

  #removalStatements(path: string): InStatement[] {
    return [
      { sql: 'DELETE FROM note WHERE path = ?', args: [path] },
      { sql: 'DELETE FROM note_link WHERE from_path = ?', args: [path] },
    ];
  }

  #noteStatements(path: string): InStatement[] {
    const file = join(this.#options.root, path);
    const stamp = stampOf(file);
    if (!stamp || !path.endsWith('.md')) return this.#removalStatements(path);
    return this.#rowStatements(path, stamp, readFileSync(file, 'utf8'));
  }

  async changed(path: string): Promise<void> {
    try {
      await (await this.#connection()).batch(this.#noteStatements(path), 'write');
    } catch (error) {
      this.#stale(error);
    }
  }

  async removed(path: string): Promise<void> {
    try {
      await (await this.#connection()).batch(this.#removalStatements(path), 'write');
    } catch (error) {
      this.#stale(error);
    }
  }

  async #indexedRows(): Promise<IndexedRows> {
    const client = await this.#connection();
    const rows = await client.execute('SELECT path, mtime, size FROM note');
    return { client, indexed: new Map(rows.rows.map((row) => [String(row.path), `${String(row.mtime)} ${String(row.size)}`])) };
  }

  #changes({ client, indexed }: IndexedRows): IndexChanges {
    const statements: InStatement[] = [];
    let count = 0;
    for (const path of markdownFiles(this.#options.root)) {
      const stamp = stampOf(join(this.#options.root, path));
      const seen = indexed.get(path);
      indexed.delete(path);
      if (!stamp || seen === `${stamp.mtime} ${stamp.size}`) continue;
      statements.push(...this.#noteStatements(path));
      count += 1;
    }
    for (const gone of indexed.keys()) {
      statements.push(...this.#removalStatements(gone));
      count += 1;
    }
    return { client, statements, count };
  }

  async #written({ client, statements, count }: IndexChanges): Promise<number> {
    if (statements.length > 0) await client.batch(statements, 'write');
    return count;
  }

  async refresh(): Promise<number> {
    return this.#written(this.#changes(await this.#indexedRows()));
  }

  #reindexPipeline(): Pipeline<void, number> {
    return Pipeline.of({ name: 'index dropped', apply: (): void => this.drop() })
      .pipe({ name: 'rows read', apply: () => this.#indexedRows() })
      .pipe({ name: 'changes listed', apply: (rows: IndexedRows) => this.#changes(rows) })
      .pipe({ name: 'changes written', apply: (changes: IndexChanges) => this.#written(changes) });
  }

  async rebuild(): Promise<number> {
    return this.#reindexPipeline().run();
  }

  async matching(words: string[], folder: string): Promise<string[]> {
    const wanted = words.filter((word) => word !== '');
    if (wanted.length === 0) return [];
    try {
      await this.refresh();
      const client = await this.#connection();
      const result = await client.execute(matchingStatement(wanted, folder));
      return result.rows.map((row) => String(row.path));
    } catch (error) {
      this.#stale(error);
      throw error;
    }
  }

  async ranked(words: string[], limit = 20): Promise<RankedNote[]> {
    const query = matchQuery(words);
    if (!query) return [];
    try {
      return await this.#ranked(query, limit);
    } catch (error) {
      this.#stale(error);
    }
    try {
      return await this.#ranked(query, limit);
    } catch (error) {
      throw new NotesIndexFailure(`the notes index failed: ${reasonOf(error)}. Run spec-run vault reindex`);
    }
  }

  async #ranked(query: string, limit: number): Promise<RankedNote[]> {
    await this.refresh();
    const client = await this.#connection();
    const result = await client.execute({
      sql: `SELECT note.path, snippet(note_words, 0, '[', ']', '…', 12) AS snippet
            FROM note_words JOIN note ON note.id = note_words.rowid
            WHERE note_words MATCH ? ORDER BY bm25(note_words) LIMIT ?`,
      args: [query, limit],
    });
    return result.rows.map((row) => ({ path: String(row.path), snippet: String(row.snippet).replace(/\s+/g, ' ').trim() }));
  }

  async connectionSettings(): Promise<ConnectionSettings> {
    const client = await this.#connection();
    const journal = await client.execute('PRAGMA journal_mode');
    const busy = await client.execute('PRAGMA busy_timeout');
    return { journalMode: String(journal.rows[0]?.[0]), busyTimeout: Number(busy.rows[0]?.[0]) };
  }

  async tables(): Promise<string[]> {
    const client = await this.#connection();
    const result = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    return result.rows.map((row) => String(row.name));
  }

  async links(path: string): Promise<string[]> {
    const client = await this.#connection();
    const result = await client.execute({ sql: 'SELECT kind, to_name FROM note_link WHERE from_path = ? ORDER BY rowid', args: [path] });
    return result.rows.map((row) => `${String(row.kind)} ${String(row.to_name)}`);
  }
}
