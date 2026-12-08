import { homedir } from 'node:os';
import type { Readable } from 'node:stream';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ACTOR_MARKER_NAME } from '../core/process-engine/values/index.ts';
import type { NotesBackend } from '../core/process-engine/io/index.ts';
import { lazySecretSource, vaultKeyReader } from '../adapters/secret-store/index.ts';
import { statePlaces } from '../mastra/store-path.ts';
import { INSIDE_A_RUN, sessionContext, sessionServer, sessionVaultCommands } from './session-server.ts';

export type SessionProcessOptions = {
  warn(line: string): void;
  env?: NodeJS.ProcessEnv;
  input?: Readable;
};

export function sessionProcessCommands(env: NodeJS.ProcessEnv, cwd: string, url?: string): NotesBackend {
  return sessionVaultCommands(env, vaultKeyReader(lazySecretSource({ env, home: env.HOME || homedir(), cwd })), url, cwd);
}

export async function serveSessionOverStdio(options: SessionProcessOptions): Promise<number> {
  const env = options.env ?? process.env;
  if (env[ACTOR_MARKER_NAME]) {
    options.warn(INSIDE_A_RUN);
    return 1;
  }
  const context = sessionContext({
    env,
    places: statePlaces(env.HOME || homedir()),
    cwd: process.cwd(),
    commands: sessionProcessCommands(env, process.cwd()),
  });
  const server = sessionServer(context);
  const input = options.input ?? process.stdin;
  const closed = new Promise<void>((resolve) => {
    input.once('end', resolve);
    input.once('close', resolve);
  });
  await server.connect(new StdioServerTransport(input));
  await closed;
  await server.close();
  return 0;
}
