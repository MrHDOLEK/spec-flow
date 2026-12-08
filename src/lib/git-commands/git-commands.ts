import type { SpawnedPrograms } from '../spawned-programs/index.ts';

export type GitPlace = {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
};

export type GitReply = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

export interface GitCommands {
  run(args: readonly string[], place?: GitPlace): Promise<GitReply>;
}

type ChunkStream = {
  on(event: 'data', listener: (chunk: Buffer | string) => void): unknown;
};

export type GitChild = {
  readonly pid?: number | undefined;
  readonly stdin?: { end(): unknown } | null;
  readonly stdout: ChunkStream | null;
  readonly stderr: ChunkStream | null;
  once(event: 'exit', listener: () => void): unknown;
  once(event: 'close', listener: (code: number | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
};

const GIT = 'git';
const FAILED = 1;

function collected(stream: ChunkStream | null): () => string {
  const chunks: Buffer[] = [];
  stream?.on('data', (chunk) => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
  return () => Buffer.concat(chunks).toString('utf8');
}

export class SpawnedGit implements GitCommands {
  readonly #programs: SpawnedPrograms<GitChild>;
  readonly #environment: NodeJS.ProcessEnv;

  constructor(programs: SpawnedPrograms<GitChild>, environment: NodeJS.ProcessEnv) {
    this.#programs = programs;
    this.#environment = environment;
  }

  async run(args: readonly string[], place: GitPlace = {}): Promise<GitReply> {
    const { child } = this.#programs.start({ command: GIT, args, cwd: place.cwd, env: place.env ?? this.#environment });
    const stdout = collected(child.stdout);
    const stderr = collected(child.stderr);
    return new Promise((resolve) => {
      let settled = false;
      const settle = (code: number, failure = '') => {
        if (settled) return;
        settled = true;
        resolve({ code, stdout: stdout(), stderr: `${stderr()}${failure}` });
      };
      child.once('error', (error) => settle(FAILED, error.message));
      child.once('close', (code) => settle(code ?? FAILED));
      child.stdin?.end();
    });
  }
}
