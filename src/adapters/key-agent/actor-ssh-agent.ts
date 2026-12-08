import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { errorText } from '../../lib/error-text/index.ts';
import { pidAlive } from '../../lib/folder-lock/index.ts';

const run = promisify(execFile);

export type SshTools = { sshAgent: string; sshAdd: string };

export const SYSTEM_SSH_TOOLS: SshTools = { sshAgent: '/usr/bin/ssh-agent', sshAdd: '/usr/bin/ssh-add' };

export type ActorSshAgentOptions = { stateFolder: string; runPid?: number; specId?: string; tools?: SshTools };

const LISTENING = /^echo Agent pid \d+;$/m;
const RECORD = /^(\d+)-(.+)\.agent$/;
const TOOL_PATH = '/usr/bin:/bin';
const STOP_WAIT_MS = 2000;
const STOP_GRACE_MS = 5000;

export function agentFolder(stateFolder: string): string {
  return join(stateFolder, 'ssh-agents');
}

async function commandOf(pid: number): Promise<string> {
  try {
    return (await run('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' })).stdout.trim();
  } catch {
    return '';
  }
}

async function startTimeOf(pid: number): Promise<string> {
  try {
    return (await run('/bin/ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8' })).stdout.trim();
  } catch {
    return '';
  }
}

type AgentRecord = { agent: number; runStarted: string };

function readRecord(path: string): AgentRecord {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<AgentRecord>;
    return { agent: Number(parsed.agent), runStarted: String(parsed.runStarted ?? '') };
  } catch {
    return { agent: Number.NaN, runStarted: '' };
  }
}

async function gone(pid: number): Promise<void> {
  for (let waited = 0; waited < STOP_WAIT_MS && pidAlive(pid); waited += 25) await new Promise((resolve) => setTimeout(resolve, 25));
}

function listening(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let shown = '';
    const done = () => {
      child.stdout?.off('data', onData);
      child.off('exit', onExit);
      child.off('error', onError);
      child.stdout?.resume();
    };
    const onData = (chunk: string) => {
      shown += chunk;
      if (!LISTENING.test(shown)) return;
      done();
      resolve();
    };
    const onExit = (code: number | null) => {
      done();
      reject(new Error(`it ended before it listened, exit ${code ?? 'by signal'}`));
    };
    const onError = (error: Error) => {
      done();
      reject(error);
    };
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', onData);
    child.once('exit', onExit);
    child.once('error', onError);
  });
}

function exited(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once('exit', () => resolve()));
}

function addKey(sshAdd: string, socket: string, keyText: string): Promise<{ code: number; error: string }> {
  return new Promise((resolve) => {
    const child = spawn(sshAdd, ['-'], { env: { PATH: TOOL_PATH, SSH_AUTH_SOCK: socket }, stdio: ['pipe', 'ignore', 'pipe'] });
    let error = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      error += chunk;
    });
    child.once('error', (failure) => resolve({ code: 1, error: failure.message }));
    child.stdin.on('error', () => undefined);
    child.once('close', (code) => resolve({ code: code ?? 1, error }));
    child.stdin.end(keyText.endsWith('\n') ? keyText : `${keyText}\n`);
  });
}

export class ActorSshAgents {
  readonly #folder: string;
  readonly #runPid: number;
  readonly #prefix: string;
  readonly #tools: SshTools;
  readonly #children = new Map<string, ChildProcess>();

  constructor(options: ActorSshAgentOptions) {
    this.#folder = agentFolder(options.stateFolder);
    this.#runPid = options.runPid ?? process.pid;
    this.#prefix = options.specId === undefined ? `${this.#runPid}-` : `${this.#runPid}-${options.specId}-`;
    this.#tools = options.tools ?? SYSTEM_SSH_TOOLS;
  }

  #name(owner: string): string {
    return `${this.#prefix}${owner}`;
  }

  socket(owner: string): string {
    return join(this.#folder, `${this.#name(owner)}.sock`);
  }

  #record(name: string): string {
    return join(this.#folder, `${name}.agent`);
  }

  async start(owner: string, keyText: string): Promise<string> {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    await this.stop(owner);
    const socket = this.socket(owner);
    const name = this.#name(owner);
    const child = spawn(this.#tools.sshAgent, ['-D', '-a', socket], { env: { PATH: TOOL_PATH }, stdio: ['ignore', 'pipe', 'ignore'] });
    this.#children.set(name, child);
    try {
      await listening(child);
    } catch (error) {
      await this.stop(owner);
      throw new Error(`ssh-agent for ${owner} gave no running agent: ${errorText(error)}`);
    }
    const record: AgentRecord = { agent: child.pid ?? Number.NaN, runStarted: await startTimeOf(this.#runPid) };
    writeFileSync(this.#record(name), JSON.stringify(record), { mode: 0o600 });
    const added = await addKey(this.#tools.sshAdd, socket, keyText);
    if (added.code !== 0) {
      await this.stop(owner);
      throw new Error(`ssh-add refused the key for ${owner}: ${added.error.trim().split('\n')[0] ?? ''}`);
    }
    return socket;
  }

  async #stopChild(child: ChildProcess): Promise<void> {
    child.kill('SIGTERM');
    const grace = setTimeout(() => child.kill('SIGKILL'), STOP_GRACE_MS);
    await exited(child);
    clearTimeout(grace);
  }

  async #stopNamed(name: string): Promise<void> {
    const record = this.#record(name);
    const socket = join(this.#folder, `${name}.sock`);
    const child = this.#children.get(name);
    this.#children.delete(name);
    const pid = readRecord(record).agent;
    if (child) {
      await this.#stopChild(child);
    } else if (pidAlive(pid) && (await commandOf(pid)).includes(`-a ${socket}`)) {
      process.kill(pid, 'SIGTERM');
      await gone(pid);
    }
    rmSync(socket, { force: true });
    rmSync(record, { force: true });
  }

  async stop(owner: string): Promise<void> {
    await this.#stopNamed(this.#name(owner));
  }

  #records(): Array<{ name: string; runPid: number }> {
    let files: string[];
    try {
      files = readdirSync(this.#folder);
    } catch {
      return [];
    }
    return files
      .map((file) => RECORD.exec(file))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => ({ name: `${match[1]}-${match[2]}`, runPid: Number(match[1]) }));
  }

  async stopAll(): Promise<void> {
    const own = this.#records().filter((entry) => entry.runPid === this.#runPid && entry.name.startsWith(this.#prefix));
    for (const record of own) await this.#stopNamed(record.name);
  }

  async #runGone(entry: { name: string; runPid: number }): Promise<boolean> {
    if (!pidAlive(entry.runPid)) return true;
    return (await startTimeOf(entry.runPid)) !== readRecord(this.#record(entry.name)).runStarted;
  }

  async stopStale(): Promise<string[]> {
    const stale: string[] = [];
    for (const entry of this.#records()) {
      if (entry.runPid === this.#runPid || !(await this.#runGone(entry))) continue;
      await this.#stopNamed(entry.name);
      stale.push(entry.name);
    }
    return stale.sort();
  }
}
