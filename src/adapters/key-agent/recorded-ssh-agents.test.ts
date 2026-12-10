import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { startedAt } from '#lib/spawned-programs';
import { ActorSshAgents, agentFolder } from './actor-ssh-agent.ts';
import { RecordedSshAgents } from './recorded-ssh-agents.ts';
import { type SshAgentStandIn, sshAgentStandIn } from './ssh-agent-stand-in.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\ndummy-key-recorded-5e2a\n-----END OPENSSH PRIVATE KEY-----\n';
const SPEC = 'ZZ-9';

type StoredRecord = { agent: number; runStarted: string; key?: string; ownerStartedAt?: number };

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

function sleeper(): number {
  const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  onTestFinished(() => {
    child.kill();
  });
  return child.pid ?? 0;
}

async function deadPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  await new Promise((resolve) => child.once('exit', resolve));
  return child.pid ?? 0;
}

function recordPath(stand: SshAgentStandIn, name: string): string {
  return join(agentFolder(stand.state), `${name}.agent`);
}

function storedRecord(stand: SshAgentStandIn, name: string): StoredRecord {
  return JSON.parse(readFileSync(recordPath(stand, name), 'utf8')) as StoredRecord;
}

function writeRecord(stand: SshAgentStandIn, name: string, record: StoredRecord): void {
  mkdirSync(agentFolder(stand.state), { recursive: true });
  writeFileSync(recordPath(stand, name), JSON.stringify(record));
}

async function withCallerClock<T>(work: () => Promise<T>): Promise<T> {
  const before = { LC_ALL: process.env.LC_ALL, TZ: process.env.TZ };
  process.env.LC_ALL = 'pl_PL.UTF-8';
  process.env.TZ = 'Asia/Tokyo';
  try {
    return await work();
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

describe('recorded ssh agents', { timeout: PROCESS_TEST_MS }, () => {
  it('recorded ssh agents: a new record holds the key of its run', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, specId: SPEC });

    await agents.start('developer', KEY);

    const record = storedRecord(stand, `${process.pid}-${SPEC}-developer`);
    expect({ key: record.key, ownerStartedAt: record.ownerStartedAt }).toEqual({ key: SPEC, ownerStartedAt: await startedAt(process.pid) });
    await agents.stopAll();
  });

  it('recorded ssh agents: list names a live agent with its owner and key', async () => {
    const stand = sshAgentStandIn();
    const owner = sleeper();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: owner, specId: SPEC });
    const socket = await agents.start('developer', KEY);
    const name = `${owner}-${SPEC}-developer`;
    const agent = storedRecord(stand, name).agent;

    const listed = await new RecordedSshAgents({ stateFolder: stand.state }).list();

    expect(listed.map((child) => ({ ...child, command: child.command.endsWith(`-D -a ${socket}`) }))).toEqual([
      { record: name, key: SPEC, pid: agent, command: true, owner: { pid: owner, started: String(await startedAt(owner)) } },
    ]);
  });

  it('recorded ssh agents: an owner whose start time cannot be read counts as alive', async () => {
    const stand = sshAgentStandIn();
    const owner = sleeper();

    const ownerAlive = await new RecordedSshAgents({ stateFolder: stand.state }).ownerAlive({ pid: owner, started: '' });

    expect(ownerAlive).toBe(true);
  });

  it('recorded ssh agents: an owner written in another locale and time zone counts as alive', async () => {
    const stand = sshAgentStandIn();
    const owner = sleeper();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: owner, specId: SPEC });
    await withCallerClock(() => agents.start('developer', KEY));
    const recorded = new RecordedSshAgents({ stateFolder: stand.state });
    const [listed] = await recorded.list();

    const ownerAlive = listed === undefined ? 'not listed' : await recorded.ownerAlive(listed.owner);

    expect({ startRead: listed !== undefined && listed.owner.started !== '', ownerAlive }).toEqual({ startRead: true, ownerAlive: true });
  });

  it('recorded ssh agents: a pid that no longer runs the agent is not listed', async () => {
    const stand = sshAgentStandIn();
    const owner = await deadPid();
    writeRecord(stand, `${owner}-${SPEC}-developer`, { agent: sleeper(), runStarted: '', key: SPEC, ownerStartedAt: 0 });
    writeRecord(stand, `${owner}-${SPEC}-qa`, { agent: await deadPid(), runStarted: '', key: SPEC, ownerStartedAt: 0 });

    const listed = await new RecordedSshAgents({ stateFolder: stand.state }).list();

    expect(listed).toEqual([]);
  });

  it('recorded ssh agents: a process with no record is never listed', async () => {
    const stand = sshAgentStandIn();
    mkdirSync(agentFolder(stand.state), { recursive: true });
    const agent = spawn(stand.tools.sshAgent, ['-D', '-a', join(agentFolder(stand.state), `${await deadPid()}-${SPEC}-developer.sock`)], { stdio: 'ignore' });
    await until(() => readdirSync(agentFolder(stand.state)).length > 0);

    const listed = await new RecordedSshAgents({ stateFolder: stand.state }).list();

    expect({ running: alive(agent.pid ?? 0), listed }).toEqual({ running: true, listed: [] });
  });

  it('recorded ssh agents: stop ends the agent and removes its record', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: await deadPid(), specId: SPEC });
    await agents.start('developer', KEY);
    const recorded = new RecordedSshAgents({ stateFolder: stand.state });
    const [listed] = await recorded.list();

    const stopped = listed === undefined ? 'not listed' : await recorded.stop(listed);
    await until(() => listed === undefined || !alive(listed.pid));

    expect({ stopped, alive: listed !== undefined && alive(listed.pid), files: readdirSync(agentFolder(stand.state)) }).toEqual({ stopped: true, alive: false, files: [] });
  });

  it('recorded ssh agents: an agent that outlives the stop keeps its record', async () => {
    const stand = sshAgentStandIn();
    const name = `${await deadPid()}-${SPEC}-developer`;
    const stubborn = join(stand.root, 'bin', 'stubborn-agent');
    writeFileSync(stubborn, ['#!/bin/bash', "trap '' TERM", ': > "$3"', 'while :; do sleep 1 & wait $!; done', ''].join('\n'));
    chmodSync(stubborn, 0o755);
    mkdirSync(agentFolder(stand.state), { recursive: true });
    const socket = join(agentFolder(stand.state), `${name}.sock`);
    const agent = spawn(stubborn, ['-D', '-a', socket], { stdio: 'ignore' });
    await until(() => existsSync(socket));
    writeRecord(stand, name, { agent: agent.pid ?? 0, runStarted: '', key: SPEC, ownerStartedAt: 0 });
    const recorded = new RecordedSshAgents({ stateFolder: stand.state });
    const [child] = await recorded.list();

    const stopped = child === undefined ? 'not listed' : await recorded.stop(child);

    expect({ stopped, records: readdirSync(agentFolder(stand.state)).filter((file) => file.endsWith('.agent')) }).toEqual({ stopped: false, records: [`${name}.agent`] });
  });
});
