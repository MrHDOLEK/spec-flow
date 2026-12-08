import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { actorServer } from '../../actor-operations/actor-server.ts';
import { boardInit, boardShow, boardSync } from '../../board/board-cards.ts';
import { type TextClock, systemTextClock } from '../../lib/clock/index.ts';
import { type BoardAction, type NewSpecOptions, actorContextFor } from '../../processes/spec-flow/api/index.ts';
import type { ActorServerFactory, NotesBackend, DocumentCommands } from '../../core/process-engine/io/index.ts';
import { type FlowRecord, type SpecFlowPorts, vaultSpecRecord } from '../../processes/spec-flow/io/index.ts';
import { boardLockPath } from '../../processes/spec-flow/values/index.ts';
import { guardedVault, lockFolderOf } from '../../adapters/note-write-lock/index.ts';
import { configuredNotes, FOLDER_RETRY_MS, homeOf, lazyNotesBackend, readTriesOf, vaultNameOf } from '../../adapters/notes-vault-plugin/index.ts';
import { GitVersionHistory, GuardedGit, repoPlace } from '../../adapters/version-history/index.ts';
import { SpawnedGit } from '../../lib/git-commands/index.ts';
import { programGroups } from '../../lib/spawned-programs/index.ts';
import { specNew } from '../../worktrees/spec-opening.ts';
import { type LocatedSpec, locateSpec } from '../../adapters/spec-files/index.ts';

export type FlowParts = {
  record(specId: string): Promise<FlowRecord>;
  actorServer: ActorServerFactory<McpServerConfig>;
  newSpec(options: NewSpecOptions): Promise<string>;
  board(action: BoardAction): Promise<string>;
};

export const NO_VAULT_KEY = 'no SPEC_VAULT_KEY: the secret source that secrets.source names gave no vault key';

export type SpecFlowPortsOptions = {
  commands: DocumentCommands;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  clock?: TextClock;
  retryMs?: number;
  lockWaitMs?: number;
};

export function specFlowPorts(options: SpecFlowPortsOptions): SpecFlowPorts {
  const env = options.env ?? process.env;
  const vaultName = vaultNameOf(env);
  return {
    documents: guardedVault({
      commands: options.commands,
      folderOnDisk: env.SPEC_VAULT_DIR || undefined,
      ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
    }),
    history: new GitVersionHistory(new GuardedGit(new SpawnedGit(programGroups(), env), env)),
    vaultName,
    place: repoPlace(options.cwd ?? process.cwd(), env.SPEC_FLOW_ROOT),
    clock: options.clock ?? systemTextClock,
    boardLock: {
      path: boardLockPath(lockFolderOf(env), vaultName),
      tries: 240,
      waitMs: options.lockWaitMs ?? 500,
      staleMinutes: 5,
    },
  };
}

export function noRecordOpened(specId: string): string {
  return `no record of ${specId} is open in this run, so it has no actor server`;
}

function backendKind(commands: DocumentCommands): NotesBackend['kind'] | undefined {
  return 'kind' in commands ? (commands as NotesBackend).kind : undefined;
}

export function flowOnBackend(ports: SpecFlowPorts, commands: DocumentCommands, retryMs: number | undefined): SpecFlowPorts {
  if (backendKind(commands) !== 'folder') return ports;
  const documents = guardedVault({
    commands,
    folderOnDisk: ports.documents.folderOnDisk,
    readTries: readTriesOf('folder'),
    retryMs: retryMs ?? FOLDER_RETRY_MS,
  });
  return { ...ports, documents };
}

export function vaultFlowParts(options: SpecFlowPortsOptions): FlowParts {
  let base: SpecFlowPorts | undefined;
  const context = (): SpecFlowPorts => {
    base ??= flowOnBackend(specFlowPorts({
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
  const boards: Record<BoardAction, (ports: SpecFlowPorts) => Promise<string>> = {
    init: boardInit,
    sync: boardSync,
    show: boardShow,
  };

  return {
    async record(specId) {
      const located = await locateSpec(context(), specId);
      opened.set(specId, located);
      return vaultSpecRecord(located.ports, located.spec, located.closedText);
    },
    actorServer(server) {
      const located = opened.get(server.specId);
      if (!located) throw new Error(noRecordOpened(server.specId));
      return actorServer(actorContextFor(server, located.ports, located.spec));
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
