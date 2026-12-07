import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { actorServer } from '../actor-operations/actor-server.ts';
import { boardInit, boardShow, boardSync } from '../board/board-cards.ts';
import type { TextClock } from '../lib/clock/index.ts';
import { type FlowContext, flowContext } from '../flow-record/flow-context.ts';
import type { BoardAction, NewSpecOptions } from '../processes/spec-flow/api/index.ts';
import type { ActorServerFactory, NotesBackend, VaultCommands } from '../core/process-engine/io/index.ts';
import type { FlowRecord } from '../processes/spec-flow/io/index.ts';
import { guardedVault } from '../vault-client/guarded-vault.ts';
import { configuredNotes, FOLDER_RETRY_MS, homeOf, lazyNotesBackend, readTriesOf } from '../vault-client/notes-backends.ts';
import { specNew } from '../worktrees/spec-opening.ts';
import { actorContextFor } from './actor-context.ts';
import { type LocatedSpec, locateSpec } from './spec-location.ts';
import { vaultSpecRecord } from './spec-record.ts';

export type FlowParts = {
  record(specId: string): Promise<FlowRecord>;
  actorServer: ActorServerFactory<McpServerConfig>;
  newSpec(options: NewSpecOptions): Promise<string>;
  board(action: BoardAction): Promise<string>;
};

export const NO_VAULT_KEY = 'no SPEC_VAULT_KEY: the secret source that secrets.source names gave no vault key';

export type VaultFlowOptions = {
  commands: VaultCommands;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  clock?: TextClock;
  retryMs?: number;
  lockWaitMs?: number;
};

export function noRecordOpened(specId: string): string {
  return `no record of ${specId} is open in this run, so it has no actor server`;
}

function backendKind(commands: VaultCommands): NotesBackend['kind'] | undefined {
  return 'kind' in commands ? (commands as NotesBackend).kind : undefined;
}

export function flowOnBackend(ctx: FlowContext, commands: VaultCommands, retryMs: number | undefined): FlowContext {
  if (backendKind(commands) !== 'folder') return ctx;
  const vault = guardedVault({
    commands,
    folderOnDisk: ctx.vault.folderOnDisk,
    readTries: readTriesOf('folder'),
    retryMs: retryMs ?? FOLDER_RETRY_MS,
  });
  return { ...ctx, vault };
}

export function vaultFlowParts(options: VaultFlowOptions): FlowParts {
  let base: FlowContext | undefined;
  const context = (): FlowContext => {
    base ??= flowOnBackend(flowContext({
      commands: options.commands,
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.clock === undefined ? {} : { clock: options.clock }),
      ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
      ...(options.lockWaitMs === undefined ? {} : { lockWaitMs: options.lockWaitMs }),
    }), options.commands, options.retryMs);
    return base;
  };
  const opened = new Map<string, LocatedSpec>();
  const boards: Record<BoardAction, (ctx: FlowContext) => Promise<string>> = {
    init: boardInit,
    sync: boardSync,
    show: boardShow,
  };

  return {
    async record(specId) {
      const located = await locateSpec(context(), specId);
      opened.set(specId, located);
      return vaultSpecRecord(located.ctx, located.spec, located.closedText);
    },
    actorServer(server) {
      const located = opened.get(server.specId);
      if (!located) throw new Error(noRecordOpened(server.specId));
      return actorServer(actorContextFor(server, located.ctx, located.spec));
    },
    async newSpec(request) {
      const answer = await specNew(context(), {
        title: request.title,
        id: request.id,
        brief: request.brief,
        work: request.work,
        worktree: request.worktree ? true : undefined,
        auto: request.auto,
      });
      return answer.text;
    },
    board: (action) => boards[action](context()),
  };
}

export type ProcessVaultPlace = {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  key: () => Promise<string>;
  pluginUrl?: string | undefined;
  stale?: ((line: string) => void) | undefined;
};

export function processVaultCommands(place: ProcessVaultPlace): NotesBackend {
  const { env } = place;
  const key = async (): Promise<string> => {
    const value = await place.key();
    if (!value) throw new Error(NO_VAULT_KEY);
    return value;
  };
  return lazyNotesBackend(() => {
    const { backend } = configuredNotes({
      home: homeOf(env),
      cwd: place.cwd ?? process.cwd(),
      env,
      key,
      ...(place.pluginUrl ? { pluginUrl: place.pluginUrl } : {}),
      ...(place.stale ? { stale: place.stale } : {}),
    });
    if (backend.kind === 'folder') return backend;
    return {
      kind: backend.kind,
      async run(command, params) {
        await key();
        return backend.run(command, params);
      },
    };
  });
}
