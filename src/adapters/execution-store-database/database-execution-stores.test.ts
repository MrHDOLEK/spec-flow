import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import { claimExecution, ExecutionRegistry, executionClaims, executionStoreOf, ProcessComposer } from '#engine/api';
import { ExecutionScope } from '#engine/runtime';
import type { StateCodec } from '#engine/storage';
import type { RowStatus } from '#engine/values';
import type { LockPolicy, Locks } from '#lib/folder-lock';
import { executionStoreContract } from '#engine/storage/execution-store.contract.ts';
import { ManualClock } from '#lib/clock';
import { installPath } from '#lib/install-root';
import { SecretRedactor } from '#lib/secret-redaction';
import { DatabaseExecutionStores } from './index.ts';

const TABLE = 'noted_executions';
const SECRET_NAME = 'OWNER_TOKEN';
const SECRET_TAIL = 'word-of-the-owner';
const SECRET = `pa"ss\\${SECRET_TAIL}`;
const SAVE_TIME = 7000;
const OWNER_COPY = installPath('src', 'run-continuity', 'open-row-copies', 'ZZ-1.fixture.sql');
const OWNER_TABLE = 'spec_run_snapshots';
const OWNER_SPEC = 'ZZ-1';
const OWNER_RUN = 'ZZ-1-mx9k0kcf-50889';

type Noted = { readonly id: string; readonly key: string; readonly notes: Record<string, unknown> };

const notedCodec: StateCodec<Noted> = {
  encode: (noted) => ({ id: noted.id, key: noted.key, status: 'running', pid: 1, data: JSON.stringify(noted) }),
  decode: (data) => JSON.parse(data) as Noted,
};

type Texted = { readonly id: string; readonly key: string; readonly text: string };

const textCodec: StateCodec<Texted> = {
  encode: (texted) => ({ id: texted.id, key: texted.key, status: 'running', pid: 1, data: texted.text }),
  decode: (text) => ({ id: '', key: '', text }),
};

type Execution = { readonly id: string; readonly key: string; readonly status: RowStatus; readonly pid: number; readonly by: string };

const executionCodec: StateCodec<Execution> = {
  encode: (execution) => ({ id: execution.id, key: execution.key, status: execution.status, pid: execution.pid, data: JSON.stringify(execution) }),
  decode: (data) => JSON.parse(data) as Execution,
};

const FIRST_PROCESS = ProcessComposer.named<undefined, undefined>('first-stand-in').state({ table: 'first_stand_in_executions', codec: executionCodec }).compose();
const SECOND_PROCESS = ProcessComposer.named<undefined, undefined>('second-stand-in').state({ table: 'second_stand_in_executions', codec: executionCodec }).compose();
const SUBJECT = 'ZZ-1';
const OWN_PID = 4242;
const LOCK_POLICY = { busy: (name: string) => new Error(name) } as unknown as LockPolicy;

class OpenLocks implements Locks {
  tryTake(): boolean {
    return true;
  }

  release(): void {}

  hold<T>(_name: string, _policy: LockPolicy, _token: string, work: () => Promise<T>): Promise<T> {
    return work();
  }
}

type StandInProcess = typeof FIRST_PROCESS;

async function suspendedExecution(definition: StandInProcess, stores: DatabaseExecutionStores, registry: ExecutionRegistry): Promise<void> {
  const store = executionStoreOf(definition, stores);
  const claims = executionClaims<Execution>({
    fields: (execution) => execution,
    registry,
    locks: new OpenLocks(),
    policy: LOCK_POLICY,
    ownPid: OWN_PID,
    alive: () => true,
    lockFolder: '/state',
    newId: (key) => `${definition.name}-${key}`,
  });
  const claim = await claimExecution(claims, store, SUBJECT, 'start');
  if (claim.kind !== 'claimed') throw new Error(`${definition.name} was refused its claim: ${claim.refusal.kind}`);
  const suspended: Execution = { id: claim.id, key: SUBJECT, status: 'suspended', pid: OWN_PID, by: definition.name };
  const scope = await ExecutionScope.claimed(claim, suspended, (execution) => store.save(execution));
  await scope.save();
  await scope.close();
}

async function storedIds(url: string, tables: readonly string[]): Promise<Record<string, unknown[]>> {
  const client = createClient({ url });
  try {
    const stored: Record<string, unknown[]> = {};
    for (const table of tables) stored[table] = (await client.execute(`SELECT run_id FROM ${table}`)).rows.map((row) => row.run_id);
    return stored;
  } finally {
    client.close();
  }
}

type OpenedDatabase = { readonly stores: DatabaseExecutionStores; readonly url: string; readonly redactor: SecretRedactor; readonly clock: ManualClock };

function openedDatabase(): OpenedDatabase {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'execution-store-database-')));
  const url = `file:${join(folder, 'executions.db')}`;
  const redactor = new SecretRedactor();
  const clock = new ManualClock();
  const stores = new DatabaseExecutionStores({ url, redactor, clock });
  onTestFinished(() => {
    stores.close();
    rmSync(folder, { recursive: true, force: true });
  });
  return { stores, url, redactor, clock };
}

type OwnerRun = { readonly runId: string; readonly specId: string; readonly status: RowStatus; readonly stop: string };

const ownerRunCodec: StateCodec<OwnerRun> = {
  encode: (run) => ({ id: run.runId, key: run.specId, status: run.status, pid: 1, data: JSON.stringify(run) }),
  decode: (data) => JSON.parse(data) as OwnerRun,
};

async function loadedOwnerCopy(url: string): Promise<void> {
  const client = createClient({ url });
  try {
    await client.executeMultiple(readFileSync(OWNER_COPY, 'utf8'));
  } finally {
    client.close();
  }
}

async function storedColumn(url: string, column: 'data' | 'updated_at'): Promise<string> {
  const client = createClient({ url });
  try {
    const { rows } = await client.execute(`SELECT ${column} FROM ${TABLE}`);
    return String(rows[0]?.[column]);
  } finally {
    client.close();
  }
}

executionStoreContract('DatabaseExecutionStores on a clock that stands still', () => openedDatabase().stores);

describe('stored data holds no secret', () => {
  it.each([
    ['a nested value', { found: [{ text: `the owner wrote ${SECRET} here` }] }],
    ['a key', { [SECRET]: 'held under the secret' }],
    ['a JSON text inside a string', { inputText: JSON.stringify({ command: `echo ${SECRET}`, nested: JSON.stringify([SECRET]) }) }],
    ['a JSON string inside a string', { input: JSON.stringify(SECRET) }],
    ['a JSON string encoded three times inside a string', { input: JSON.stringify(JSON.stringify(JSON.stringify(SECRET))) }],
  ])('in %s, in no escaped form', async (_place, notes) => {
    const { stores, url, redactor } = openedDatabase();
    redactor.remember(SECRET_NAME, SECRET);

    await stores.open(TABLE, notedCodec).save({ id: 'a-1', key: 'a', notes });

    const stored = await storedColumn(url, 'data');
    expect(stored).not.toContain(SECRET_TAIL);
    expect(stored).toContain(`[secret: ${SECRET_NAME}]`);
  });

  it('keeps the original text of a string that holds no secret', async () => {
    const { stores, url, redactor } = openedDatabase();
    redactor.remember(SECRET_NAME, SECRET);
    const noted: Noted = { id: 'a-1', key: 'a', notes: { inputText: '{ "a" : 1 }' } };

    await stores.open(TABLE, notedCodec).save(noted);

    expect(await storedColumn(url, 'data')).toBe(JSON.stringify(noted));
  });

  it('in data that is not JSON', async () => {
    const { stores, url, redactor } = openedDatabase();
    redactor.remember(SECRET_NAME, SECRET);

    await stores.open(TABLE, textCodec).save({ id: 'a-1', key: 'a', text: `the owner wrote ${SECRET} here` });

    const stored = await storedColumn(url, 'data');
    expect(stored).not.toContain(SECRET);
    expect(stored).toContain(`[secret: ${SECRET_NAME}]`);
  });
});

describe('owner copies in the database', () => {
  it('reads the open row of an owner copy back through latest and every', async () => {
    const { stores, url } = openedDatabase();
    await loadedOwnerCopy(url);
    const store = stores.open(OWNER_TABLE, ownerRunCodec);

    const [latest, every] = await Promise.all([store.latest(OWNER_SPEC), store.every()]);

    const expected = { runId: OWNER_RUN, specId: OWNER_SPEC, status: 'suspended', stop: 'permission-prompt' };
    expect(latest).toMatchObject(expected);
    expect(every).toEqual([latest]);
  });
});

describe('a table per process', () => {
  it('two processes keep their tables', async () => {
    const { stores, url } = openedDatabase();
    const registry = new ExecutionRegistry();

    await suspendedExecution(FIRST_PROCESS, stores, registry);
    await suspendedExecution(SECOND_PROCESS, stores, registry);

    const read = { first: await executionStoreOf(FIRST_PROCESS, stores).every(), second: await executionStoreOf(SECOND_PROCESS, stores).every() };
    expect({ ...read, stored: await storedIds(url, ['first_stand_in_executions', 'second_stand_in_executions']) }).toEqual({
      first: [{ id: 'first-stand-in-ZZ-1', key: SUBJECT, status: 'suspended', pid: OWN_PID, by: 'first-stand-in' }],
      second: [{ id: 'second-stand-in-ZZ-1', key: SUBJECT, status: 'suspended', pid: OWN_PID, by: 'second-stand-in' }],
      stored: { first_stand_in_executions: ['first-stand-in-ZZ-1'], second_stand_in_executions: ['second-stand-in-ZZ-1'] },
    });
  });

  it('refuses the store of a process that names no table', () => {
    const { stores } = openedDatabase();
    const unstored = ProcessComposer.named<undefined, undefined>('unstored-stand-in').compose();

    const opening = () => executionStoreOf(unstored, stores);

    expect(opening).toThrow('the process unstored-stand-in names no table for its executions');
  });
});

describe('database table names', () => {
  it('refuses a table name that is more than letters, digits and _', () => {
    const { stores } = openedDatabase();

    const opening = () => stores.open(`${TABLE}; DROP TABLE ${TABLE}`, notedCodec);

    expect(opening).toThrow(/letters, digits and _/);
  });
});

describe('database save sequence', () => {
  it("stamps a save with the clock's time", async () => {
    const { stores, url, clock } = openedDatabase();
    await clock.advance(SAVE_TIME);

    await stores.open(TABLE, notedCodec).save({ id: 'a-1', key: 'a', notes: {} });

    expect(await storedColumn(url, 'updated_at')).toBe(String(SAVE_TIME));
  });
});
