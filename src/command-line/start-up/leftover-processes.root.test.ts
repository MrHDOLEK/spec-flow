import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { createClient } from '@libsql/client';
import { describe, expect, it, onTestFinished } from 'vitest';
import { ActorSshAgents } from '#adapters/key-agent';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { type SshAgentStandIn, sshAgentStandIn } from '#adapters/key-agent/ssh-agent-stand-in.fixture.ts';
import { SystemClock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { runStatePlaces } from '#processes/spec-flow/api';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { newSnapshot } from '#processes/spec-flow/values';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { leftoverProcesses } from './leftover-processes.root.ts';
import { processObjects } from './process-objects.ts';
import { xdgFolders } from '#lib/xdg-folders';

const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\ndummy-key-leftover-7d3c\n-----END OPENSSH PRIVATE KEY-----\n';
const SPEC = 'ZZ-9';

const STORE_FILE_ENDINGS = ['', '-wal', '-shm'];
const COLLECT_ROUNDS = 3;
const WRITER_OPEN = 'transaction open';
const KILLED_WRITER = `
const { createClient } = require('@libsql/client');
(async () => {
  const client = createClient({ url: process.argv[1] });
  const transaction = await client.transaction('write');
  await transaction.execute('PRAGMA cache_size = 1');
  await transaction.execute('DELETE FROM spec_run_snapshots');
  await transaction.execute('CREATE TABLE filler (bytes BLOB)');
  await transaction.execute('WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 64) INSERT INTO filler SELECT randomblob(4000) FROM n');
  process.stdout.write('${WRITER_OPEN}\\n');
  setInterval(() => undefined, 60000);
})();
`;

type Report = { readonly clear: boolean; readonly lines: readonly string[] };
type LeftAgent = { readonly pid: number; readonly socket: string };

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

async function closeDroppedConnections(): Promise<void> {
  for (let round = 0; round < COLLECT_ROUNDS; round += 1) {
    collectGarbage();
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(check: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !check(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
}

async function deadPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  await new Promise((resolve) => child.once('exit', resolve));
  return child.pid ?? 0;
}

function homeIn(stand: SshAgentStandIn): string {
  const home = join(stand.root, 'home');
  mkdirSync(home);
  return home;
}

async function leftAgents(stand: SshAgentStandIn, home: string, owner: number, actors: readonly string[]): Promise<LeftAgent[]> {
  const agents = new ActorSshAgents({ stateFolder: runStatePlaces(xdgFolders({}, home).state).folder, tools: stand.tools, runPid: owner, specId: SPEC });
  const left: LeftAgent[] = [];
  for (const actor of actors) {
    const socket = await agents.start(actor, KEY);
    const record = JSON.parse(readFileSync(socket.replace(/\.sock$/, '.agent'), 'utf8')) as { agent: number };
    left.push({ pid: record.agent, socket });
  }
  return left;
}

function agentCommand(stand: SshAgentStandIn, agent: LeftAgent): string {
  return `/bin/bash ${stand.tools.sshAgent} -D -a ${agent.socket}`;
}

async function saveLiveRow(home: string, owner: number): Promise<void> {
  const stores = new DatabaseExecutionStores({ url: runStatePlaces(xdgFolders({}, home).state).storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
  try {
    const opened = newSnapshot(SPEC, false, { runId: `${SPEC}-row-${owner}`, pid: owner, at: '2026-12-10T00:00:00.000Z' });
    await runStoreOf(stores).save({ ...opened, status: 'suspended' });
  } finally {
    stores.close();
  }
}

function fileNames(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())
    .sort();
}

function checksum(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function filePrints(folder: string): string[] {
  return fileNames(folder).map((path) => `${path} ${checksum(path)}`);
}

async function report(home: string, check: boolean, readStoreFile?: (path: string) => Buffer | undefined): Promise<Report> {
  const lines: string[] = [];
  const clear = await leftoverProcesses({ home, env: { HOME: home }, check, objects: processObjects(), print: (line) => lines.push(line), readStoreFile });
  return { clear, lines };
}

async function killedWriter(storeUrl: string): Promise<void> {
  const writer = spawn(process.execPath, ['-e', KILLED_WRITER, storeUrl], { stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = new Promise((resolve) => writer.once('exit', resolve));
  await Promise.race([new Promise((resolve) => writer.stdout.once('data', resolve)), exited]);
  writer.kill('SIGKILL');
  await exited;
}

describe('leftover report', { timeout: PROCESS_TEST_MS }, () => {
  it('leftover report: --check prints one line per leftover and stops nothing', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    const left = await leftAgents(stand, home, owner, ['developer', 'qa']);

    const checked = await report(home, true);

    expect({ ...checked, alive: left.map((agent) => alive(agent.pid)) }).toEqual({
      clear: false,
      lines: left.map((agent) => `leftover process: ${agent.pid} (${agentCommand(stand, agent)}), run ${owner}, key ${SPEC}`),
      alive: [true, true],
    });
  });

  it('leftover report: install stops each leftover', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const left = await leftAgents(stand, home, await deadPid(), ['developer']);

    const installed = await report(home, false);
    await until(() => !left.some((agent) => alive(agent.pid)));

    expect({ ...installed, alive: left.map((agent) => alive(agent.pid)) }).toEqual({
      clear: true,
      lines: left.map((agent) => `leftover process stopped: ${agent.pid} (${agentCommand(stand, agent)})`),
      alive: [false],
    });
  });

  it('leftover report: a home with no state folder gets no file', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);

    const checked = await report(home, true);

    expect({ ...checked, entries: readdirSync(home, { recursive: true }) }).toEqual({ clear: true, lines: [], entries: [] });
  });

  it('leftover report: a state folder with only ssh-agents and a progress log gets no new file', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    await leftAgents(stand, home, await deadPid(), ['developer']);
    writeFileSync(join(runStatePlaces(xdgFolders({}, home).state).folder, `${SPEC}.progress.log`), 'analyst work started\n');
    const before = filePrints(home);

    const checked = await report(home, true);

    expect({ lines: checked.lines.length, files: filePrints(home) }).toEqual({ lines: 1, files: before });
  });

  it('leftover report: a store without side files keeps every file', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    await leftAgents(stand, home, owner, ['developer']);
    await saveLiveRow(home, owner);
    const before = filePrints(home);

    const checked = await report(home, true);

    expect({ ...checked, files: filePrints(home) }).toEqual({ clear: true, lines: [], files: before });
  });

  it('leftover report: a WAL store without side files gets no side files', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    await leftAgents(stand, home, owner, ['developer']);
    const store = runStatePlaces(xdgFolders({}, home).state).store;
    const writer = createClient({ url: runStatePlaces(xdgFolders({}, home).state).storeUrl });
    await writer.execute('PRAGMA journal_mode=WAL');
    await saveLiveRow(home, owner);
    await writer.execute('PRAGMA wal_checkpoint(TRUNCATE)');
    writer.close();
    for (const side of ['-wal', '-shm']) rmSync(`${store}${side}`, { force: true });
    const before = filePrints(home);

    const checked = await report(home, true);

    expect({ ...checked, files: filePrints(home) }).toEqual({ clear: true, lines: [], files: before });
  });

  it('leftover report: a store with side files keeps every file', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    await leftAgents(stand, home, owner, ['developer']);
    const writerHome = join(stand.root, 'writer-home');
    const writer = runStatePlaces(xdgFolders({}, writerHome).state);
    mkdirSync(writer.folder, { recursive: true });
    const holder = createClient({ url: writer.storeUrl });
    onTestFinished(() => holder.close());
    await holder.execute('PRAGMA journal_mode=WAL');
    await holder.execute('SELECT count(*) FROM sqlite_master');
    await saveLiveRow(writerHome, owner);
    for (const ending of STORE_FILE_ENDINGS) copyFileSync(`${writer.store}${ending}`, `${runStatePlaces(xdgFolders({}, home).state).store}${ending}`);
    const before = filePrints(home);

    const checked = await report(home, true);
    await closeDroppedConnections();

    expect({ ...checked, sideFiles: before.filter((print) => /spec-run\.db-(wal|shm) /.test(print)).length, files: filePrints(home) }).toEqual({
      clear: true,
      lines: [],
      sideFiles: 2,
      files: before,
    });
  });

  it('leftover report: a store with a hot journal reads as before its open transaction', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    await leftAgents(stand, home, owner, ['developer']);
    await saveLiveRow(home, owner);
    await killedWriter(runStatePlaces(xdgFolders({}, home).state).storeUrl);
    const before = filePrints(home);

    const checked = await report(home, true);
    await closeDroppedConnections();

    expect({ ...checked, journals: before.filter((print) => /spec-run\.db-journal /.test(print)).length, files: filePrints(home) }).toEqual({
      clear: true,
      lines: [],
      journals: 1,
      files: before,
    });
  });

  it('leftover report: a store that changes during each read prints leftover check skipped', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    const owner = await deadPid();
    await leftAgents(stand, home, owner, ['developer']);
    await saveLiveRow(home, owner);
    const store = runStatePlaces(xdgFolders({}, home).state).store;
    let reads = 0;
    const changingStore = (path: string): Buffer | undefined => {
      reads += 1;
      return path === store ? Buffer.concat([readFileSync(path), Buffer.from([reads])]) : undefined;
    };

    const installed = await report(home, false, changingStore);

    expect({ clear: installed.clear, lines: installed.lines.map((line) => line.startsWith('leftover check skipped: ')) }).toEqual({ clear: true, lines: [true] });
  });

  it('leftover report: a store that does not load prints leftover check skipped', async () => {
    const stand = sshAgentStandIn();
    const home = homeIn(stand);
    await leftAgents(stand, home, await deadPid(), ['developer']);
    writeFileSync(runStatePlaces(xdgFolders({}, home).state).store, 'not a store '.repeat(512));

    const installed = await report(home, false);

    expect({ clear: installed.clear, lines: installed.lines.map((line) => line.startsWith('leftover check skipped: ')) }).toEqual({ clear: true, lines: [true] });
  });
});
