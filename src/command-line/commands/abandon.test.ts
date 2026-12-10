import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, expect, it } from 'vitest';
import { lockTaken } from '#lib/folder-lock';
import { installPath } from '#lib/install-root';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { claimExecution } from '#engine/api';
import { lockPathOf, type RowStatus } from '#engine/values';
import { SystemClock } from '#lib/clock';
import { runStoreOf } from '#processes/spec-flow/dsl';
import type { RunStore } from '#processes/spec-flow/storage';
import { runStatePlaces } from '#processes/spec-flow/values';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { processObjects, type RunClaims, runClaims } from '../start-up/index.ts';
import { command as abandon } from './abandon.ts';
import { type CliDeps, EXIT } from './cli-command.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { xdgFolders } from '#lib/xdg-folders';

const ZZ_1_FIXTURE = installPath('src', 'run-continuity', 'open-row-copies', 'ZZ-1.fixture.sql');
const ZZ_1_COPY = installPath('src', 'run-continuity', 'open-row-copies', 'ZZ-1.json');
const DEAD_PID = 999999;

const folders: string[] = [];
const stores: DatabaseExecutionStores[] = [];
const releases: (() => void)[] = [];

afterEach(() => {
  for (const release of releases.splice(0)) release();
  for (const store of stores.splice(0)) store.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type TemporaryHome = { home: string; stateFolder: string; store: RunStore; claims: RunClaims; reopened: () => RunStore };

function temporaryHome(): TemporaryHome {
  const home = mkdtempSync(`${tmpdir()}/spec-run-abandon-`);
  folders.push(home);
  const places = runStatePlaces(xdgFolders({}, home).state);
  mkdirSync(places.folder, { recursive: true });
  const open = () => {
    const opened = new DatabaseExecutionStores({ url: places.storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
    stores.push(opened);
    return runStoreOf(opened);
  };
  return { home, stateFolder: places.folder, store: open(), claims: runClaims(processObjects(), places.folder), reopened: open };
}

type LoadedRow = { run_id: string; spec_id: string; status: string; pid: number; updated_at: number; data: Record<string, unknown> };

async function loadedFixture(home: string): Promise<LoadedRow> {
  const client = createClient({ url: runStatePlaces(xdgFolders({}, home).state).storeUrl });
  await client.executeMultiple(readFileSync(ZZ_1_FIXTURE, 'utf8'));
  const { rows } = await client.execute('SELECT run_id, spec_id, status, pid, data, updated_at FROM spec_run_snapshots');
  client.close();
  const row = rows[0];
  return {
    run_id: String(row?.run_id),
    spec_id: String(row?.spec_id),
    status: String(row?.status),
    pid: Number(row?.pid),
    updated_at: Number(row?.updated_at),
    data: JSON.parse(String(row?.data)) as Record<string, unknown>,
  };
}

function withCopyPid(loaded: LoadedRow, copy: LoadedRow): LoadedRow {
  return { ...loaded, pid: copy.pid, data: { ...loaded.data, pid: copy.data.pid } };
}

function suspendedRow(place: TemporaryHome): Promise<void> {
  return place.store.save({ ...freshSnapshot('ZZ-1', false), status: 'suspended' });
}

function cliDeps(place: TemporaryHome, out: string[], err: string[]): CliDeps {
  return {
    store: () => place.store,
    claims: () => place.claims,
    flow: {
      record: async () => {
        throw new Error('not used');
      },
      actorServer: () => {
        throw new Error('not used');
      },
      newSpec: async () => ({ id: '', text: '' }),
      board: async () => '',
      specKnown: async () => false,
      projectHook: async () => undefined,
      boardInitMissing: async () => ({ lines: [], refusal: undefined }),
    },
    runSpec: async () => {
      throw new Error('not used');
    },
    runProcess: async () => {
      throw new Error('not used');
    },
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: async () => EXIT.done,
    installMachine: async () => false,
    env: { HOME: place.home },
    cwd: place.home,
    print: (line) => out.push(line),
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
}

it('abandon ends an open row', async () => {
  const place = temporaryHome();
  const loaded = await loadedFixture(place.home);
  const copy = JSON.parse(readFileSync(ZZ_1_COPY, 'utf8')) as LoadedRow;
  const out: string[] = [];

  const code = await abandon.run(['ZZ-1'], cliDeps(place, out, []));

  const row = await place.reopened().latest('ZZ-1');
  expect(withCopyPid(loaded, copy)).toEqual(copy);
  expect({ code, status: row?.status, holds: row !== undefined && place.claims.opening.holds(row) }).toEqual({ code: EXIT.done, status: 'ended', holds: false });
  expect(out).toEqual([expect.stringMatching(/^ZZ-1 ended\b/)]);
});

it('abandon leaves a running row alone', async () => {
  const place = temporaryHome();
  await place.store.save({ ...freshSnapshot('ZZ-1', false), pid: process.ppid });
  const err: string[] = [];

  const code = await abandon.run(['ZZ-1'], cliDeps(place, [], err));

  expect({ code, status: (await place.reopened().latest('ZZ-1'))?.status, err }).toEqual({
    code: EXIT.failed,
    status: 'running',
    err: [`ZZ-1: the run is running in pid ${process.ppid}. Stop it first.`],
  });
});

it('abandon leaves a row alone while a live owner holds the run lock', async () => {
  const place = temporaryHome();
  await suspendedRow(place);
  const claim = await claimExecution(place.claims, place.store, 'ZZ-1', 'resume');
  if (claim.kind === 'claimed') releases.push(claim.release);
  const err: string[] = [];

  const code = await abandon.run(['ZZ-1'], cliDeps(place, [], err));

  expect({ claim: claim.kind, code, status: (await place.reopened().latest('ZZ-1'))?.status, err }).toEqual({
    claim: 'claimed',
    code: EXIT.failed,
    status: 'suspended',
    err: [`ZZ-1: pid ${process.pid} holds the run lock. Stop it first.`],
  });
});

it('abandon takes over a run lock that a dead pid left, ends the row and releases the lock', async () => {
  const place = temporaryHome();
  await suspendedRow(place);
  const folder = lockPathOf(place.stateFolder, 'ZZ-1');
  mkdirSync(dirname(folder), { recursive: true });
  lockTaken(folder, 'ZZ-1-dead-run');
  writeFileSync(join(folder, 'pid'), String(DEAD_PID));

  const code = await abandon.run(['ZZ-1'], cliDeps(place, [], []));

  expect({ code, status: (await place.reopened().latest('ZZ-1'))?.status, lockLeft: existsSync(folder) }).toEqual({
    code: EXIT.done,
    status: 'ended',
    lockLeft: false,
  });
});

it('abandon names an unknown owner of a fresh half-made run lock', async () => {
  const place = temporaryHome();
  await suspendedRow(place);
  mkdirSync(lockPathOf(place.stateFolder, 'ZZ-1'), { recursive: true });
  const err: string[] = [];

  const code = await abandon.run(['ZZ-1'], cliDeps(place, [], err));

  expect({ code, status: (await place.reopened().latest('ZZ-1'))?.status, err }).toEqual({
    code: EXIT.failed,
    status: 'suspended',
    err: ['ZZ-1: another process holds the run lock. Stop it first.'],
  });
});

it.each<[string, RowStatus | undefined]>([
  ['no row', undefined],
  ['an ended row', 'ended'],
  ['a success row', 'success'],
])('abandon finds no open run in %s', async (_case, status) => {
  const place = temporaryHome();
  if (status !== undefined) await place.store.save({ ...freshSnapshot('ZZ-1', false), status });
  const err: string[] = [];

  const code = await abandon.run(['ZZ-1'], cliDeps(place, [], err));

  expect({ code, status: (await place.reopened().latest('ZZ-1'))?.status, err }).toEqual({
    code: EXIT.failed,
    status,
    err: ['ZZ-1: no open run'],
  });
});
