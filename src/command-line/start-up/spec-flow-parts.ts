import { type TextClock, systemTextClock } from '#lib/clock';
import {
  type BoardAction,
  type BoardInitOptions,
  type NewSpecOptions,
  type DocumentsBackend,
  type HookAnswers,
  type HookFill,
  type HookRound,
  type MissingParts,
  type SpecFlowPorts,
  type SpecRunRecord,
  type ToolServerFactory,
  FLOW_SERVER_NAME,
  actorContextFor,
  actorTools,
  boardInit,
  boardInitMissing,
  boardLockPath,
  boardShow,
  boardSync,
  fillProjectHook,
  hookRound,
  specNew,
  specRunRecord,
  vaultSpecRecord,
} from '#processes/spec-flow/api';
import type { DocumentCommands } from '#engine/api';
import { SpawnedGit } from '#lib/git-commands';
import { programGroups } from '#lib/spawned-programs';
import { configuredNotesBackend, FOLDER_READ_TRIES, FOLDER_RETRY_MS, type NotesConfiguration, type NotesSettings } from './notes-backends.ts';
import { homeOf } from './home-folder.ts';

async function specFiles() {
  return import('#adapters/spec-files');
}

async function actorServers() {
  return import('#adapters/coding-agent');
}

type LocatedSpec = Awaited<ReturnType<Awaited<ReturnType<typeof specFiles>>['locateSpec']>>;

type ActorServers = Awaited<ReturnType<typeof actorServers>>;

type OpenedRecord = { located: LocatedSpec; servers: ActorServers };

type FlowToolServer = ReturnType<ActorServers['sdkToolServer']>;

type OpenedSpec = { id: string; text: string };

export type ProjectHookRound = HookRound & { fill(answers: HookAnswers): Promise<HookFill> };

export type FlowParts = {
  record(specId: string): Promise<SpecRunRecord>;
  actorServer: ToolServerFactory<FlowToolServer>;
  newSpec(options: NewSpecOptions): Promise<OpenedSpec>;
  board(action: BoardAction, options?: BoardInitOptions): Promise<string>;
  specKnown(specId: string): Promise<boolean>;
  projectHook(specId?: string): Promise<ProjectHookRound | undefined>;
  boardInitMissing(specId?: string): Promise<MissingParts>;
};

export const NO_VAULT_KEY = 'no SPEC_VAULT_KEY: the secret source that secrets.source names gave no vault key';

export type SpecFlowPortsOptions = {
  commands: DocumentCommands;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  clock?: TextClock;
  retryMs?: number;
  lockWaitMs?: number;
  notes?: () => NotesSettings;
};

export async function specFlowPorts(options: SpecFlowPortsOptions): Promise<SpecFlowPorts> {
  const env = options.env ?? process.env;
  const { vaultNameOf } = await import('#adapters/notes-vault-plugin');
  const { guardedVault, lockFolderOf, recordLocks } = await import('#adapters/note-write-lock');
  const { GitVersionHistory, GuardedGit, gitBranches, gitSpecClosing, repoPlace } = await import('#adapters/version-history');
  const { DiskRepositoryFiles, diskSpecFiles } = await import('#adapters/spec-files');
  const { KnowledgeSource, vaultKnowledgeRecord } = await import('#adapters/vault-knowledge');
  const { MarkdownNoteRules, NOTES_LINT_FILE } = await import('#adapters/note-lint');
  const { notesFolderOf, notesLintSettings } = await import('#adapters/settings-files');
  const notes = options.notes?.();
  const vaultName = vaultNameOf(env);
  const boardLock = {
    path: boardLockPath(lockFolderOf(env, homeOf(env)), vaultName),
    tries: 240,
    waitMs: options.lockWaitMs ?? 500,
    staleMinutes: 5,
  };
  const git = new GuardedGit(new SpawnedGit(programGroups(), env), env);
  const documents = guardedVault({
    commands: options.commands,
    folderOnDisk: notes?.folder ? notesFolderOf(notes, homeOf(env)) : undefined,
    ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
  });
  return {
    documents,
    history: new GitVersionHistory(git),
    vaultName,
    place: await repoPlace(git, options.cwd ?? process.cwd(), env.SPEC_FLOW_ROOT),
    clock: options.clock ?? systemTextClock,
    files: new DiskRepositoryFiles(),
    locks: recordLocks(vaultName, boardLock),
    noteRules: new MarkdownNoteRules(notesLintSettings(NOTES_LINT_FILE)),
    specFiles: diskSpecFiles,
    branches: gitBranches(git),
    closing: gitSpecClosing(git, env),
    knowledge: new KnowledgeSource(documents),
    knowledgeRecord: vaultKnowledgeRecord,
  };
}

export function noRecordOpened(specId: string): string {
  return `no record of ${specId} is open in this run, so it has no actor server`;
}

function backendKind(commands: DocumentCommands): DocumentsBackend['kind'] | undefined {
  return 'kind' in commands ? (commands as DocumentsBackend).kind : undefined;
}

export async function flowOnBackend(ports: SpecFlowPorts, commands: DocumentCommands, retryMs: number | undefined): Promise<SpecFlowPorts> {
  if (backendKind(commands) !== 'folder') return ports;
  const { guardedVault } = await import('#adapters/note-write-lock');
  const { KnowledgeSource } = await import('#adapters/vault-knowledge');
  const documents = guardedVault({
    commands,
    folderOnDisk: ports.documents.folderOnDisk,
    readTries: FOLDER_READ_TRIES,
    retryMs: retryMs ?? FOLDER_RETRY_MS,
  });
  return { ...ports, documents, knowledge: new KnowledgeSource(documents) };
}

export function vaultFlowParts(options: SpecFlowPortsOptions): FlowParts {
  let base: Promise<SpecFlowPorts> | undefined;
  const context = (): Promise<SpecFlowPorts> => {
    base ??= specFlowPorts({
      commands: options.commands,
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.clock === undefined ? {} : { clock: options.clock }),
      ...(options.retryMs === undefined ? {} : { retryMs: options.retryMs }),
      ...(options.lockWaitMs === undefined ? {} : { lockWaitMs: options.lockWaitMs }),
      ...(options.notes === undefined ? {} : { notes: options.notes }),
    }).then((ports) => flowOnBackend(ports, options.commands, options.retryMs));
    return base;
  };
  const checkoutContext = async (specId: string | undefined): Promise<SpecFlowPorts> => {
    const { checkoutPortsOf } = await specFiles();
    const base = await context();
    return (specId === undefined ? undefined : await checkoutPortsOf(base, specId)) ?? base;
  };
  const opened = new Map<string, OpenedRecord>();
  const boards: Record<BoardAction, (ports: SpecFlowPorts, options?: BoardInitOptions) => Promise<string>> = {
    init: boardInit,
    sync: boardSync,
    show: boardShow,
  };

  return {
    async record(specId) {
      const { locateSpec } = await specFiles();
      const located = await locateSpec(await context(), specId);
      opened.set(specId, { located, servers: await actorServers() });
      return specRunRecord(vaultSpecRecord(located.ports, located.spec, located.closedText), located.ports, located.spec, located.closedText);
    },
    actorServer(server) {
      const record = opened.get(server.subject);
      if (!record) throw new Error(noRecordOpened(server.subject));
      return record.servers.sdkToolServer(FLOW_SERVER_NAME, actorTools(actorContextFor(server, record.located.ports, record.located.spec)));
    },
    async newSpec(request) {
      const answer = await specNew(await context(), {
        title: request.title,
        id: request.id,
        brief: request.brief,
        work: request.work,
        worktree: request.worktree ? true : undefined,
        auto: request.auto,
      });
      return { id: answer.spec.id, text: answer.text };
    },
    board: async (action, options) => boards[action](await context(), options),
    async specKnown(specId) {
      const { specKnown } = await specFiles();
      return specKnown(await context(), specId);
    },
    async projectHook(specId) {
      const { diskRepositoryTooling } = await specFiles();
      const ports = await checkoutContext(specId);
      const round = hookRound(ports, diskRepositoryTooling);
      return round && { ...round, fill: async (answers) => fillProjectHook(ports, answers) };
    },
    boardInitMissing: async (specId) => boardInitMissing(await checkoutContext(specId)),
  };
}

export type ProcessVaultPlace = {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  key: () => Promise<string>;
  configuration: () => NotesConfiguration;
  pluginUrl?: string | undefined;
  stale?: ((line: string) => void) | undefined;
};

export function processVaultCommands(place: ProcessVaultPlace): DocumentsBackend {
  const { env } = place;
  const key = async (): Promise<string> => {
    const value = await place.key();
    if (!value) throw new Error(NO_VAULT_KEY);
    return value;
  };
  const backend = configuredNotesBackend(
    {
      home: homeOf(env),
      cwd: place.cwd ?? process.cwd(),
      env,
      key,
      ...(place.pluginUrl ? { pluginUrl: place.pluginUrl } : {}),
      ...(place.stale ? { stale: place.stale } : {}),
    },
    place.configuration,
  );
  return {
    get kind() {
      return backend.kind;
    },
    async run(command, params) {
      if (backend.kind !== 'folder') await key();
      return backend.run(command, params);
    },
  };
}
