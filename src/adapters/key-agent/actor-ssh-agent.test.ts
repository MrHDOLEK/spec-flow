import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startedAt } from '#lib/spawned-programs';
import { ActorSshAgents, agentFolder } from './actor-ssh-agent.ts';
import { type SshAgentStandIn, sshAgentStandIn } from './ssh-agent-stand-in.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';

const KEY_ONE = '-----BEGIN OPENSSH PRIVATE KEY-----\ndummy-key-one-4b1e\n-----END OPENSSH PRIVATE KEY-----\n';
const KEY_TWO = '-----BEGIN OPENSSH PRIVATE KEY-----\ndummy-key-two-8c3d\n-----END OPENSSH PRIVATE KEY-----';
const REFUSED_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nrefused-key-0a9f\n-----END OPENSSH PRIVATE KEY-----\n';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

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

function recordPath(stand: SshAgentStandIn, runPid: number, owner: string): string {
  return join(agentFolder(stand.state), `${runPid}-${owner}.agent`);
}

function agentPid(stand: SshAgentStandIn, runPid: number, owner: string): number {
  return (JSON.parse(readFileSync(recordPath(stand, runPid, owner), 'utf8')) as { agent: number }).agent;
}

function writeRecord(stand: SshAgentStandIn, runPid: number, owner: string, record: { agent: number; runStarted: string; ownerStartedAt?: number }): void {
  mkdirSync(agentFolder(stand.state), { recursive: true });
  writeFileSync(recordPath(stand, runPid, owner), JSON.stringify(record));
}

function sleeper(): number {
  const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
  cleanups.push(() => child.kill());
  return child.pid ?? 0;
}

async function deadPid(): Promise<number> {
  const child = spawn('/usr/bin/true');
  await new Promise((resolve) => child.once('exit', resolve));
  return child.pid ?? 0;
}

describe('actor ssh agent', { timeout: PROCESS_TEST_MS }, () => {
  it("ssh agent: one agent per actor process holds only the profile's key, loaded from memory", async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    const developer = await agents.start('developer', KEY_ONE);
    const slice = await agents.start('S1', KEY_TWO);
    expect(developer).toBe(join(agentFolder(stand.state), `${process.pid}-developer.sock`));
    expect(slice).toBe(join(agentFolder(stand.state), `${process.pid}-S1.sock`));
    expect(readFileSync(join(stand.log, `added-${process.pid}-developer.sock`), 'utf8')).toBe(KEY_ONE);
    expect(readFileSync(join(stand.log, `added-${process.pid}-S1.sock`), 'utf8')).toBe(`${KEY_TWO}\n`);
    expect(readFileSync(join(stand.log, 'add.calls'), 'utf8').trim().split('\n')).toEqual([`- SOCK=${developer}`, `- SOCK=${slice}`]);
    expect(readFileSync(join(stand.log, 'agent.calls'), 'utf8').trim().split('\n')).toEqual([`-D -a ${developer}`, `-D -a ${slice}`]);
    const seen = readFileSync(join(stand.log, 'add.env'), 'utf8');
    expect(seen).not.toContain('dummy-key');
    expect(seen).not.toMatch(/^SSH_AGENT_PID=/m);
    expect(alive(agentPid(stand, process.pid, 'developer'))).toBe(true);
    expect(alive(agentPid(stand, process.pid, 'S1'))).toBe(true);
    await agents.stopAll();
  });

  it("ssh agent: it stops at the process's end and at a suspend", async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    const developer = await agents.start('developer', KEY_ONE);
    await agents.start('S1', KEY_TWO);
    await agents.start('S2', KEY_TWO);
    const pids = ['developer', 'S1', 'S2'].map((owner) => agentPid(stand, process.pid, owner));
    await agents.stop('developer');
    expect(alive(pids[0] ?? 0)).toBe(false);
    expect(existsSync(developer)).toBe(false);
    expect(alive(pids[1] ?? 0)).toBe(true);
    await agents.stopAll();
    await until(() => !pids.some(alive));
    expect(pids.map(alive)).toEqual([false, false, false]);
    expect(readdirSync(agentFolder(stand.state))).toEqual([]);
  });

  it("ssh agent: stale agents stop at the run's start", async () => {
    const stand = sshAgentStandIn();
    const gone = await deadPid();
    const holder = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    cleanups.push(() => holder.kill());
    const left = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: gone });
    const held = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: holder.pid ?? 0 });
    await left.start('developer', KEY_ONE);
    await held.start('qa', KEY_TWO);
    const leftPid = agentPid(stand, gone, 'developer');
    const heldPid = agentPid(stand, holder.pid ?? 0, 'qa');
    const fresh = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    expect(await fresh.stopStale()).toEqual([`${gone}-developer`]);
    await until(() => !alive(leftPid));
    expect(alive(leftPid)).toBe(false);
    expect(alive(heldPid)).toBe(true);
    expect(readdirSync(agentFolder(stand.state)).sort()).toEqual([`${holder.pid}-qa.agent`, `${holder.pid}-qa.sock`]);
    await held.stopAll();
  });

  it('ssh agent: a stop kills only the agent its record names', async () => {
    const stand = sshAgentStandIn();
    const other = sleeper();
    const gone = await deadPid();
    writeRecord(stand, process.pid, 'developer', { agent: other, runStarted: 'now' });
    writeRecord(stand, gone, 'qa', { agent: other, runStarted: 'then' });
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    await agents.stop('developer');
    expect(await agents.stopStale()).toEqual([`${gone}-qa`]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(alive(other)).toBe(true);
    expect(readdirSync(agentFolder(stand.state))).toEqual([]);
  });

  it('ssh agent: an agent whose run PID now names another process is stale', async () => {
    const stand = sshAgentStandIn();
    const holder = sleeper();
    const held = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: holder });
    await held.start('qa', KEY_ONE);
    const pid = agentPid(stand, holder, 'qa');
    writeRecord(stand, holder, 'qa', { agent: pid, runStarted: 'Thu Jan  1 00:00:00 1970', ownerStartedAt: 0 });
    const fresh = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    expect(await fresh.stopStale()).toEqual([`${holder}-qa`]);
    await until(() => !alive(pid));
    expect(alive(pid)).toBe(false);
    expect(alive(holder)).toBe(true);
  });

  it('ssh agent: an owner whose start reads a second off its record is the same run and keeps its agent', async () => {
    const stand = sshAgentStandIn();
    const holder = sleeper();
    const held = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, runPid: holder });
    await held.start('qa', KEY_ONE);
    const pid = agentPid(stand, holder, 'qa');
    writeRecord(stand, holder, 'qa', { agent: pid, runStarted: '', ownerStartedAt: ((await startedAt(holder)) ?? 0) + 1 });
    const fresh = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });

    const stale = await fresh.stopStale();

    expect({ stale, running: alive(pid) }).toEqual({ stale: [], running: true });
    await held.stopAll();
  });

  it('ssh agent: an ssh-add that exits before it reads the key fails the start with its own words', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    const large = `${KEY_ONE}${'x'.repeat(512 * 1024)}\n`;
    await expect(agents.start('early', large)).rejects.toThrow('ssh-add refused the key for early: early exit');
    expect(readdirSync(agentFolder(stand.state))).toEqual([]);
  });

  it('ssh agent: a key the agent refuses stops that agent, and the error holds no key', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    const started = agents.start('developer', REFUSED_KEY);
    await expect(started).rejects.toThrow('ssh-add refused the key for developer: Error loading key "(stdin)": invalid format');
    await expect(started).rejects.not.toThrow('refused-key-0a9f');
    expect(readdirSync(agentFolder(stand.state))).toEqual([]);
  });

  it('ssh agents: two specs keep their own agent per actor', async () => {
    const stand = sshAgentStandIn();
    const one = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, specId: 'ZZ-1' });
    const two = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools, specId: 'ZZ-2' });
    const first = await one.start('developer', KEY_ONE);
    const second = await two.start('developer', KEY_TWO);
    expect([first, second]).toEqual([
      join(agentFolder(stand.state), `${process.pid}-ZZ-1-developer.sock`),
      join(agentFolder(stand.state), `${process.pid}-ZZ-2-developer.sock`),
    ]);
    const pids = [agentPid(stand, process.pid, 'ZZ-1-developer'), agentPid(stand, process.pid, 'ZZ-2-developer')];
    expect(pids.map(alive)).toEqual([true, true]);
    await one.stopAll();
    await until(() => !alive(pids[0] ?? 0));
    expect(pids.map(alive)).toEqual([false, true]);
    expect(existsSync(second)).toBe(true);
    expect(await two.stopStale()).toEqual([]);
    await two.stopAll();
  });

  it('ssh agent: a stop waits on the exit event of an agent that ends slowly', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    await agents.start('developer-slow', KEY_ONE);
    const pid = agentPid(stand, process.pid, 'developer-slow');
    await agents.stop('developer-slow');
    expect(alive(pid)).toBe(false);
  });

  it('ssh agent: the cleanup stops a -D -a stand-in that a test left running', async () => {
    const stand = sshAgentStandIn();
    const agents = new ActorSshAgents({ stateFolder: stand.state, tools: stand.tools });
    await agents.start('developer', KEY_ONE);
    const pid = agentPid(stand, process.pid, 'developer');

    await stand.stop();
    await until(() => !alive(pid));

    expect(alive(pid)).toBe(false);
  });
});
