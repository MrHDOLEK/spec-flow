import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { SystemClock } from '../../lib/clock/index.ts';
import { hangupHandler } from '../../core/process-engine/runtime/index.ts';
import { PromptQueue } from '../../processes/spec-flow/operators/index.ts';
import type { HumanChannel } from '../../core/process-engine/io/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { actorEnvironment } from './actor-environment.ts';
import { ActorProcesses } from './actor-processes.ts';
import { stubBox } from './stub-claude.fixture.ts';

function neverAnswering(): HumanChannel {
  return {
    present: true,
    close: () => {},
    choose: () => new Promise(() => {}),
    allowOrDeny: (_permission, _minutes, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  };
}

function ownGroup(): string {
  return execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).trim();
}

function groupGone(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return false;
  } catch {
    return true;
  }
}

function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

async function until(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 25));
}

function spawnGroupStub(processes: ActorProcesses, claude: string, log: string, env: Record<string, string | undefined>) {
  return processes.spawn(
    { command: claude, args: ['--output-format', 'stream-json'], env: { ...env, STUB_LOG: log }, signal: new AbortController().signal },
    () => {},
  );
}

describe('launch', { timeout: PROCESS_TEST_MS }, () => {
  it('launch: each child has its own process group', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    spawnGroupStub(processes, box.claude, box.log, process.env);
    spawnGroupStub(processes, box.claude, box.log, process.env);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    const groups = [...box.text().matchAll(/pid=(\d+) pgid=(\d+)/g)].map((match) => [match[1], match[2]]);
    expect(groups).toHaveLength(2);
    for (const [pid, pgid] of groups) {
      expect(pgid).toBe(pid);
      expect(pgid).not.toBe(ownGroup());
    }
    await processes.endAll(2000);
  });

  it('launch: a hangup ends every child and leaves none', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    spawnGroupStub(processes, box.claude, box.log, process.env);
    spawnGroupStub(processes, box.claude, box.log, process.env);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    const pids = processes.children().map((child) => child.pid);
    const grandchildren = [...box.text().matchAll(/grandchild=(\d+)/g)].map((match) => Number(match[1]));
    const exits: number[] = [];
    await hangupHandler({
      clock: new SystemClock(),
      queue: new PromptQueue({ clock: new SystemClock(), terminal: neverAnswering(), permissionMinutes: 10 }),
      endChildren: async () => {
        await processes.endAll(3000);
      },
      writeSuspend: async () => {},
      writeInterrupted: async () => {},
      exit: (code) => exits.push(code),
    })('SIGHUP');
    await until(() => pids.every(groupGone) && grandchildren.every(processGone) && processes.children().length === 0);
    expect(pids.every(groupGone)).toBe(true);
    expect(grandchildren.every(processGone)).toBe(true);
    expect(processes.children()).toEqual([]);
    expect(exits).toEqual([1]);
  });

  it('launch: no actor gets the vault key', async () => {
    const box = stubBox('group');
    const processes = new ActorProcesses();
    const base = { ...process.env, SPEC_VAULT_KEY: 'secret-value', SPEC_RUN_CLAUDE_HOME: '/Users/someone/.claude-mastra' };
    spawnGroupStub(processes, box.claude, box.log, actorEnvironment(base, 'ZZ-1', { claudeHome: '/Users/someone/.claude-mastra' }));
    spawnGroupStub(processes, box.claude, box.log, base);
    await until(() => (box.text().match(/grandchild=/g) ?? []).length === 2);
    await processes.endAll(2000);
    const text = box.text();
    expect(text).not.toContain('SPEC_VAULT_KEY');
    expect(text).not.toContain('secret-value');
    expect(text).toContain('SPEC_RUN_ACTOR=ZZ-1');
    expect(text).toContain('CLAUDE_CONFIG_DIR=/Users/someone/.claude-mastra');
  });
});
