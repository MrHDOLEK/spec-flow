import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import type { AgentOperation, AgentOperations } from '../../core/process-engine/api/index.ts';
import { ACTOR_MARKER_NAME, SESSION_SERVER_INSTRUCTIONS, SESSION_SERVER_NAME } from '../../processes/spec-flow/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { EXIT } from '../views/index.ts';
import { configuredNotesBackend, homeOf } from './notes-backends.ts';
import { flowOnBackend, specFlowPorts } from './spec-flow-parts.ts';

export const INSIDE_A_RUN = "inside a run, use the run's tools";

const SESSION_SERVER_VERSION = '0.1.0';

type DocumentCommands = Parameters<typeof specFlowPorts>[0]['commands'];

type NotesBackend = ReturnType<typeof configuredNotesBackend>;

type KeyReader = () => Promise<string>;

export type StoreFiles = Readonly<{ store: string; storeUrl: string }>;

export type ToolServerPlace = {
  env: NodeJS.ProcessEnv;
  places: StoreFiles;
  cwd: string;
  commands: DocumentCommands;
};

export type ToolServeOptions = {
  warn(line: string): void;
  env?: NodeJS.ProcessEnv;
  input?: Readable;
};

export async function sessionVaultCommands(env: NodeJS.ProcessEnv, key: KeyReader, url?: string, cwd: string = process.cwd()): Promise<NotesBackend> {
  const home = homeOf(env);
  const { loadConfiguration } = await import('../../adapters/settings-files/index.ts');
  return configuredNotesBackend({ home, cwd, env, key, ...(url ? { pluginUrl: url } : {}) }, () => loadConfiguration({ home, cwd, env }).configuration);
}

export async function sessionProcessCommands(env: NodeJS.ProcessEnv, cwd: string, url?: string): Promise<NotesBackend> {
  const home = homeOf(env);
  const { loadConfiguration } = await import('../../adapters/settings-files/index.ts');
  const { lazySecretSource, vaultKeyReader } = await import('../../adapters/secret-store/index.ts');
  const kind = () => loadConfiguration({ home, cwd, env }).configuration.secrets.source;
  return sessionVaultCommands(env, vaultKeyReader(lazySecretSource({ env, home, kind })), url, cwd);
}

export async function specFlowOperations(place: ToolServerPlace): Promise<AgentOperations> {
  const { sessionOperations } = await import('../../actor-operations/session-scope.ts');
  const { holdsSpec, LibsqlRunStore, statusLine } = await import('../../mastra/workflows/run-store.ts');
  let store: InstanceType<typeof LibsqlRunStore> | undefined;
  const latest = async (specId: string) => {
    if (!existsSync(place.places.store)) return undefined;
    store ??= new LibsqlRunStore(place.places.storeUrl);
    return store.latest(specId);
  };
  const flow = await flowOnBackend(await specFlowPorts({ commands: place.commands, cwd: place.cwd, env: place.env }), place.commands, undefined);
  const context = {
    flow,
    runHolds: async (specId: string) => holdsSpec(await latest(specId)),
    runStatus: async (specId: string) => {
      const snapshot = await latest(specId);
      return snapshot ? statusLine(snapshot) : `${specId}: no run`;
    },
  };
  const operations: AgentOperation[] = sessionOperations.map((operation) => ({
    name: operation.name,
    description: operation.description,
    inputSchema: operation.inputSchema,
    call: (args) => operation.run(context, { ...args }),
  }));
  return { name: SESSION_SERVER_NAME, version: SESSION_SERVER_VERSION, instructions: SESSION_SERVER_INSTRUCTIONS, byProcess: new Map([[specFlow.name, operations]]) };
}

export async function serveAgentTools(options: ToolServeOptions): Promise<number> {
  const env = options.env ?? process.env;
  if (env[ACTOR_MARKER_NAME]) {
    options.warn(INSIDE_A_RUN);
    return EXIT.failed;
  }
  const { statePlaces } = await import('../../mastra/store-path.ts');
  const cwd = process.cwd();
  const operations = await specFlowOperations({ env, places: statePlaces(homeOf(env)), cwd, commands: await sessionProcessCommands(env, cwd) });
  const { serveToolsOverStdio } = await import('../../bridges/agent-tool-server/index.ts');
  await serveToolsOverStdio(operations, options.input ?? process.stdin);
  return EXIT.done;
}
