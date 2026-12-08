import { type ChildProcess, spawn } from 'node:child_process';
import { SystemClock } from '../clock/index.ts';
import { type GroupSignal, NodeSpawnedPrograms, type ProgramStart } from './spawned-programs.ts';

function spawnInGroup(program: ProgramStart): ChildProcess {
  return spawn(program.command, program.args, { cwd: program.cwd, env: program.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
}

function signalGroup(pid: number, signal: GroupSignal): void {
  try {
    process.kill(-pid, signal);
  } catch {
    return;
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function programGroups(): NodeSpawnedPrograms<ChildProcess> {
  return new NodeSpawnedPrograms({ spawn: spawnInGroup, signalGroup, groupAlive, clock: new SystemClock() });
}
