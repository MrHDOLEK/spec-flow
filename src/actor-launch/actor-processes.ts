import { spawn, type ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { type StreamEvent, streamEvent } from '../actor-stream/actor-stream.ts';
import { VAULT_KEY_NAME } from '../flow-contracts/actor-environment.ts';
import { childEnvironment } from '../lib/child-environment/index.ts';

export type StreamReader = (event: StreamEvent) => void;

export type ChildRecord = { pid: number; args: string[]; process: ChildProcess };

const GRACE_MS = 5_000;

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

function lineSplitter(onEvent: StreamReader): (chunk: Buffer | string) => void {
  let rest = '';
  return (chunk) => {
    rest += String(chunk);
    let index = rest.indexOf('\n');
    while (index >= 0) {
      const line = rest.slice(0, index);
      rest = rest.slice(index + 1);
      const event = line.trim() === '' ? undefined : streamEvent(line);
      if (event) onEvent(event);
      index = rest.indexOf('\n');
    }
  };
}

export const SPAWN_REFUSED = 'the run hung up: no new actor process starts';

export class ActorProcesses {
  readonly #children = new Map<number, ChildRecord>();
  #refusing = false;

  refuseSpawns(): void {
    this.#refusing = true;
  }

  children(): ChildRecord[] {
    return [...this.#children.values()];
  }

  spawn(options: SpawnOptions, onEvent: StreamReader, onStart?: (child: ChildRecord) => void): SpawnedProcess {
    if (this.#refusing) throw new Error(SPAWN_REFUSED);
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: childEnvironment(options.env, undefined, [VAULT_KEY_NAME]) as NodeJS.ProcessEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    });
    const out = new PassThrough();
    const split = lineSplitter(onEvent);
    child.stdout?.on('data', (chunk: Buffer) => {
      split(chunk);
      out.write(chunk);
    });
    child.stdout?.on('end', () => out.end());
    child.stderr?.resume();
    const pid = child.pid ?? -1;
    const record = { pid, args: options.args, process: child };
    if (pid > 0) this.#children.set(pid, record);
    child.once('exit', () => this.#children.delete(pid));
    options.signal.addEventListener('abort', () => signalGroup(pid, 'SIGTERM'), { once: true });
    onStart?.(record);
    return {
      stdin: child.stdin as NonNullable<ChildProcess['stdin']>,
      stdout: out,
      get killed() {
        return child.killed;
      },
      get exitCode() {
        return child.exitCode;
      },
      get signalCode() {
        return child.signalCode;
      },
      kill: (signal: NodeJS.Signals) => child.kill(signal),
      on: ((event: 'exit' | 'error', listener: (...args: any[]) => void) => {
        child.on(event, listener);
      }) as SpawnedProcess['on'],
      once: ((event: 'exit' | 'error', listener: (...args: any[]) => void) => {
        child.once(event, listener);
      }) as SpawnedProcess['once'],
      off: ((event: 'exit' | 'error', listener: (...args: any[]) => void) => {
        child.off(event, listener);
      }) as SpawnedProcess['off'],
    };
  }

  async endAll(graceMs: number = GRACE_MS): Promise<number[]> {
    const pids = [...this.#children.keys()];
    for (const pid of pids) signalGroup(pid, 'SIGTERM');
    const deadline = Date.now() + graceMs;
    while (pids.some(groupAlive) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    for (const pid of pids.filter(groupAlive)) signalGroup(pid, 'SIGKILL');
    return pids;
  }
}
