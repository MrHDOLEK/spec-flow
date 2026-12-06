import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { type SessionContext, sessionOperations } from '../actor-operations/session-scope.ts';
import { type FlowContext, flowContext } from '../flow-record/flow-context.ts';
import { storePath, storeUrl } from '../mastra/store-path.ts';
import { holdsSpec, LibsqlRunStore, statusLine } from '../mastra/workflows/run-store.ts';
import type { NotesBackend } from '../flow-contracts/notes-backend.ts';
import { configuredNotes, lazyNotesBackend } from '../vault-client/notes-backends.ts';
import type { VaultCommands } from '../flow-contracts/notes-backend.ts';
import { flowOnBackend } from '../vault-flow/vault-flow-parts.ts';
import type { KeyReader } from '../secret-source/vault-key.ts';

export const SESSION_SERVER_NAME = 'spec-run';
export const INSIDE_A_RUN = "inside a run, use the run's tools";

export type SessionPlace = {
  env: NodeJS.ProcessEnv;
  home: string;
  cwd: string;
  commands: VaultCommands;
};

export function sessionVaultCommands(env: NodeJS.ProcessEnv, key: KeyReader, url?: string, cwd: string = process.cwd()): NotesBackend {
  return lazyNotesBackend(
    () => configuredNotes({ home: env.HOME || homedir(), cwd, env, key, ...(url ? { pluginUrl: url } : {}) }).backend,
  );
}

export function sessionContext(place: SessionPlace): SessionContext {
  let store: LibsqlRunStore | undefined;
  const latest = async (specId: string) => {
    if (!existsSync(storePath(place.home))) return undefined;
    store ??= new LibsqlRunStore(storeUrl(place.home));
    return store.latest(specId);
  };
  const flow: FlowContext = flowOnBackend(flowContext({ commands: place.commands, cwd: place.cwd, env: place.env }), place.commands, undefined);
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
