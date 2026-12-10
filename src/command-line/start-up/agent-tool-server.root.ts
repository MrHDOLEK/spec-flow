import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { type AgentOperations, executionStoreOf } from '#engine/api';
import {
  ACTOR_MARKER_NAME,
  type RunStore,
  runStatePlaces,
  SESSION_SERVER_INSTRUCTIONS,
  SESSION_SERVER_NAME,
  type SessionContext,
  sessionTools,
  statusLine,
} from '#processes/spec-flow/api';
import { SecretRedactor } from '#lib/secret-redaction';
import { specFlow } from '#processes/spec-flow/dsl';
import { EXIT } from '../views/index.ts';
import { configuredNotesBackend } from './notes-backends.ts';
import { homeOf } from './home-folder.ts';
import { runStateOf } from './run-state.ts';
import { flowOnBackend, specFlowPorts } from './spec-flow-parts.ts';
import { type ClaimObjects, runClaims } from './run-claims.ts';

export const INSIDE_A_RUN = "inside a run, use the run's tools";

const SESSION_SERVER_VERSION = '0.1.0';

type DocumentCommands = Parameters<typeof specFlowPorts>[0]['commands'];

type NotesBackend = ReturnType<typeof configuredNotesBackend>;

type KeyReader = () => Promise<string>;

export type StoreFiles = Readonly<{ folder: string; store: string; storeUrl: string }>;

export type ToolServerPlace = {
  objects: ClaimObjects;
  env: NodeJS.ProcessEnv;
  places: StoreFiles;
  cwd: string;
  commands: DocumentCommands;
};

export type ToolServeOptions = {
  objects: ClaimObjects;
  warn(line: string): void;
  env?: NodeJS.ProcessEnv;
  input?: Readable;
};

export async function sessionVaultCommands(env: NodeJS.ProcessEnv, key: KeyReader, url?: string, cwd: string = process.cwd()): Promise<NotesBackend> {
  const home = homeOf(env);
  const { loadConfiguration } = await import('#adapters/settings-files');
  return configuredNotesBackend({ home, cwd, env, key, ...(url ? { pluginUrl: url } : {}) }, () => loadConfiguration({ home, cwd, env }).configuration);
}

export async function sessionProcessCommands(env: NodeJS.ProcessEnv, cwd: string, url?: string): Promise<NotesBackend> {
  const home = homeOf(env);
  const { loadConfiguration } = await import('#adapters/settings-files');
  const { lazySecretSource, vaultKeyReader } = await import('#adapters/secret-store');
  const kind = () => loadConfiguration({ home, cwd, env }).configuration.secrets.source;
  return sessionVaultCommands(env, vaultKeyReader(lazySecretSource({ env, home, kind })), url, cwd);
}

export async function specFlowOperations(place: ToolServerPlace): Promise<AgentOperations> {
  const { DatabaseExecutionStores } = await import('#adapters/execution-store-database');
  const { objects } = place;
  const claims = runClaims(objects, place.places.folder);
  let store: RunStore | undefined;
  const latest = async (specId: string) => {
    if (!existsSync(place.places.store)) return undefined;
    store ??= executionStoreOf(specFlow, new DatabaseExecutionStores({ url: place.places.storeUrl, redactor: new SecretRedactor(), clock: objects.clock }));
    return store.latest(specId);
  };
  const { loadConfiguration } = await import('#adapters/settings-files');
  const notes = () => loadConfiguration({ home: homeOf(place.env), cwd: place.cwd, env: place.env }).configuration.notes;
  const flow = await flowOnBackend(await specFlowPorts({ commands: place.commands, cwd: place.cwd, env: place.env, notes }), place.commands, undefined);
  const context: SessionContext = {
    flow,
    runHolds: async (specId: string) => {
      const snapshot = await latest(specId);
      return snapshot !== undefined && claims.opening.holds(snapshot);
    },
    runStatus: async (specId: string) => {
      const snapshot = await latest(specId);
      return snapshot ? statusLine(snapshot, claims.opening.shownStatus(snapshot)) : `${specId}: no run`;
    },
  };
  return { name: SESSION_SERVER_NAME, version: SESSION_SERVER_VERSION, instructions: SESSION_SERVER_INSTRUCTIONS, byProcess: new Map([[specFlow.name, sessionTools(context)]]) };
}

export async function serveAgentTools(options: ToolServeOptions): Promise<number> {
  const env = options.env ?? process.env;
  if (env[ACTOR_MARKER_NAME]) {
    options.warn(INSIDE_A_RUN);
    return EXIT.failed;
  }
  const cwd = process.cwd();
  const operations = await specFlowOperations({ objects: options.objects, env, places: runStateOf(env, homeOf(env)), cwd, commands: await sessionProcessCommands(env, cwd) });
  const { serveToolsOverStdio } = await import('#bridges/agent-tool-server');
  await serveToolsOverStdio(operations, options.input ?? process.stdin);
  return EXIT.done;
}
