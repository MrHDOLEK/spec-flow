import { type Client, createClient } from '@libsql/client';
import type { ExecutionStore, ExecutionStoreFactory, StateCodec } from '../../core/process-engine/storage/index.ts';
import type { Clock } from '../../lib/clock/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { redactedData } from './encoded-data-redaction.ts';

const BUSY_TIMEOUT_MS = 5000;
const TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type DatabasePlace = { readonly url: string; readonly redactor: Redactor; readonly clock: Clock };

type TableStatements = { readonly create: string; readonly save: string; readonly latest: string; readonly every: string };

function tableStatements(table: string): TableStatements {
  if (!TABLE_NAME.test(table)) throw new Error(`an execution table name holds only letters, digits and _, not ${JSON.stringify(table)}`);
  return {
    create: `CREATE TABLE IF NOT EXISTS ${table} (
      run_id TEXT PRIMARY KEY,
      spec_id TEXT NOT NULL,
      status TEXT NOT NULL,
      pid INTEGER NOT NULL,
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )`,
    save: `INSERT INTO ${table} (run_id, spec_id, status, pid, data, updated_at)
      VALUES (?, ?, ?, ?, ?, MAX(?, COALESCE((SELECT MAX(updated_at) FROM ${table}), 0) + 1))
      ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, pid = excluded.pid, data = excluded.data,
        updated_at = excluded.updated_at`,
    latest: `SELECT data FROM ${table} WHERE spec_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT 1`,
    every: `SELECT data FROM ${table} ORDER BY updated_at, rowid`,
  };
}

class DatabaseExecutionStore<State> implements ExecutionStore<State> {
  readonly #place: DatabasePlace;
  readonly #client: Client;
  readonly #codec: StateCodec<State>;
  readonly #statements: TableStatements;
  readonly #ready: () => Promise<void>;

  constructor(place: DatabasePlace, client: Client, codec: StateCodec<State>, statements: TableStatements, ready: () => Promise<void>) {
    this.#place = place;
    this.#client = client;
    this.#codec = codec;
    this.#statements = statements;
    this.#ready = ready;
  }

  async latest(key: string): Promise<State | undefined> {
    await this.#ready();
    const { rows } = await this.#client.execute({ sql: this.#statements.latest, args: [key] });
    const data = rows[0]?.data;
    return typeof data === 'string' ? this.#codec.decode(data) : undefined;
  }

  async save(state: State): Promise<void> {
    await this.#ready();
    const row = this.#codec.encode(state);
    await this.#client.execute({
      sql: this.#statements.save,
      args: [row.id, row.key, row.status, row.pid, redactedData(row.data, this.#place.redactor), this.#place.clock.now()],
    });
  }

  async every(): Promise<readonly State[]> {
    await this.#ready();
    const { rows } = await this.#client.execute(this.#statements.every);
    return rows.map((row) => this.#codec.decode(String(row.data)));
  }
}

export class DatabaseExecutionStores implements ExecutionStoreFactory {
  readonly #place: DatabasePlace;
  readonly #client: Client;
  readonly #tables = new Map<string, Promise<void>>();

  constructor(place: DatabasePlace) {
    this.#place = place;
    this.#client = createClient({ url: place.url });
  }

  open<State>(table: string, codec: StateCodec<State>): ExecutionStore<State> {
    const statements = tableStatements(table);
    return new DatabaseExecutionStore(this.#place, this.#client, codec, statements, () => this.#tableReady(table, statements));
  }

  close(): void {
    this.#client.close();
  }

  #tableReady(table: string, statements: TableStatements): Promise<void> {
    const known = this.#tables.get(table);
    if (known !== undefined) return known;
    const ready = this.#created(statements);
    this.#tables.set(table, ready);
    return ready;
  }

  async #created(statements: TableStatements): Promise<void> {
    await this.#client.execute(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    await this.#client.execute(statements.create);
  }
}
