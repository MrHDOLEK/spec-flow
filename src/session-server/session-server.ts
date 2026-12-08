import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { type SessionContext, sessionOperations } from '../actor-operations/session-scope.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { specFlowPorts } from '../command-line/start-up/index.ts';
import { holdsSpec, LibsqlRunStore, statusLine } from '../mastra/workflows/run-store.ts';
import type { NotesBackend, DocumentCommands } from '../core/process-engine/io/index.ts';
import type { StatePlaces } from '../core/process-engine/values/index.ts';
import { configuredNotes, lazyNotesBackend } from '../adapters/notes-vault-plugin/index.ts';
import { flowOnBackend } from '../command-line/start-up/index.ts';
import type { KeyReader } from '../adapters/secret-store/index.ts';

export const SESSION_SERVER_NAME = 'spec-run';
export const INSIDE_A_RUN = "inside a run, use the run's tools";

export type SessionPlace = {
  env: NodeJS.ProcessEnv;
  places: StatePlaces;
  cwd: string;
  commands: DocumentCommands;
};

export function sessionVaultCommands(env: NodeJS.ProcessEnv, key: KeyReader, url?: string, cwd: string = process.cwd()): NotesBackend {
  return lazyNotesBackend(
    () => configuredNotes({ home: env.HOME || homedir(), cwd, env, key, ...(url ? { pluginUrl: url } : {}) }).backend,
  );
}

export function sessionContext(place: SessionPlace): SessionContext {
  let store: LibsqlRunStore | undefined;
  const latest = async (specId: string) => {
    if (!existsSync(place.places.store)) return undefined;
    store ??= new LibsqlRunStore(place.places.storeUrl);
    return store.latest(specId);
  };
  const flow: SpecFlowPorts = flowOnBackend(specFlowPorts({ commands: place.commands, cwd: place.cwd, env: place.env }), place.commands, undefined);
  return {
    flow,
    runHolds: async (specId) => holdsSpec(await latest(specId)),
    runStatus: async (specId) => {
      const snapshot = await latest(specId);
      return snapshot ? statusLine(snapshot) : `${specId}: no run`;
    },
  };
}

export function sessionServer(context: SessionContext): McpServer {
  const server = new McpServer(
    { name: SESSION_SERVER_NAME, version: '0.1.0' },
    { instructions: 'The spec flow for a Claude Code session or Codex: open a spec, read the board, read and write notes' },
  );
  for (const operation of sessionOperations) {
    server.registerTool(operation.name, { description: operation.description, inputSchema: operation.inputSchema }, async (args) => ({
      content: [{ type: 'text' as const, text: await operation.run(context, args as Record<string, unknown>) }],
    }));
  }
  return server;
}
