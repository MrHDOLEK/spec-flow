import { setTimeout as sleep } from 'node:timers/promises';
import { DuckDBConnection } from '@mastra/duckdb';
import { errorText } from '../../lib/error-text/index.ts';

const LOCK_CONFLICT = /Could not set lock on file/;

export const LOCK_WAIT_STEP_MS = 50;

export const LOCK_WAIT_LIMIT_MS = 5000;

type Statements = Parameters<DuckDBConnection['executeTransaction']>[0];
type PruneBatch = Parameters<DuckDBConnection['pruneBatch']>[0];

export class BriefDuckDBAccess extends DuckDBConnection {
  readonly #file: string;
  readonly #lockWaitMs: number;
  #users = 0;
  #open: Promise<DuckDBConnection> | undefined;
  #closing: Promise<void> = Promise.resolve();

  constructor(file: string, lockWaitMs: number = LOCK_WAIT_LIMIT_MS) {
    super({ path: file });
    this.#file = file;
    this.#lockWaitMs = lockWaitMs;
  }

  override async getConnection(): Promise<never> {
    throw new Error(`${this.#file} opens for one statement at a time: use query, execute, executeBatch or executeTransaction`);
  }

  override query<T = Record<string, unknown>>(sql: string, params?: unknown[], timeoutMs?: number): Promise<T[]> {
    return this.#briefly((db) => db.query<T>(sql, params, timeoutMs));
  }

  override execute(sql: string, params?: unknown[]): Promise<void> {
    return this.#briefly((db) => db.execute(sql, params));
  }

  override executeBatch(sqlStatements: readonly string[]): Promise<void> {
    return this.#briefly((db) => db.executeBatch(sqlStatements));
  }

  override executeTransaction(statements: Statements): Promise<void> {
    return this.#briefly((db) => db.executeTransaction(statements));
  }

  override pruneBatch(batch: PruneBatch): Promise<number> {
    return this.#briefly((db) => db.pruneBatch(batch));
  }

  override async close(): Promise<void> {
    this.#closeIfIdle();
    await this.#closing;
  }

  async #briefly<T>(work: (db: DuckDBConnection) => Promise<T>): Promise<T> {
    this.#users += 1;
    try {
      this.#open ??= this.#opened();
      return await work(await this.#open);
    } finally {
      this.#users -= 1;
      if (this.#users === 0) setImmediate(() => this.#closeIfIdle());
    }
  }

  #closeIfIdle(): void {
    const open = this.#open;
    if (this.#users > 0 || open === undefined) return;
    this.#open = undefined;
    this.#closing = open.then(
      (db) => db.close(),
      () => undefined,
    );
  }

  async #opened(): Promise<DuckDBConnection> {
    await this.#closing;
    const until = Date.now() + this.#lockWaitMs;
    for (;;) {
      const db = new DuckDBConnection({ path: this.#file });
      try {
        (await db.getConnection()).closeSync();
        return db;
      } catch (error) {
        await db.close();
        if (!LOCK_CONFLICT.test(errorText(error)) || Date.now() >= until) throw error;
        await sleep(LOCK_WAIT_STEP_MS);
      }
    }
  }
}
