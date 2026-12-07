import type { ChildProcess } from 'node:child_process';
import { PassThrough } from 'node:stream';
import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { type StreamEvent, streamEvent } from '../actor-stream/actor-stream.ts';
import { VAULT_KEY_NAME } from '../core/process-engine/values/index.ts';
import { childEnvironment } from '../lib/child-environment/index.ts';
import { programGroups, type SpawnedPrograms, type StartedProgram } from '../lib/spawned-programs/index.ts';

export type StreamReader = (event: StreamEvent) => void;

export type ChildRecord = StartedProgram<ChildProcess>;

const GRACE_MS = 5_000;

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
  readonly #programs: SpawnedPrograms<ChildProcess> = programGroups();

  refuseSpawns(): void {
    this.#programs.refuseStarts(SPAWN_REFUSED);
  }

  children(): ChildRecord[] {
    return this.#programs.started();
  }

  spawn(options: SpawnOptions, onEvent: StreamReader, onStart?: (child: ChildRecord) => void): SpawnedProcess {
    const record = this.#programs.start({
      command: options.command,
      args: options.args,
      cwd: options.cwd,
      env: childEnvironment(options.env, undefined, [VAULT_KEY_NAME]) as NodeJS.ProcessEnv,
      signal: options.signal,
    });
    const child = record.child;
    const out = new PassThrough();
    const split = lineSplitter(onEvent);
    child.stdout?.on('data', (chunk: Buffer) => {
      split(chunk);
      out.write(chunk);
    });
    child.stdout?.on('end', () => out.end());
    child.stderr?.resume();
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

  endAll(graceMs: number = GRACE_MS): Promise<number[]> {
    return this.#programs.endAll(graceMs);
  }
}
