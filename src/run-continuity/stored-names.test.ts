import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { createClient } from '@libsql/client';
import { Mastra } from '@mastra/core';
import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { ActorProcesses, LaunchLog, missedLine } from '#adapters/coding-agent';
import {
  ACTORS,
  ARCHIVE_FACT,
  CLOSE_FACT,
  CLOSE_ITEM,
  CLOSE_SEQUENCE,
  fieldOf,
  FLOW_SERVER_NAME,
  handOffMissingLine,
  handOffWrittenLine,
  lineText,
  LOG_LINE,
  logLines,
  OWNER_INTERRUPTED,
  OWNER_TOLD_DELIVERED,
  requiredLine,
  type RunSnapshot,
  runStatePlaces,
  SESSION_SERVER_NAME,
  SPEC_KIT,
  SPEC_TRACE_KEY,
  statusLine,
  suspendLine,
  toldHash,
  toldLine,
  withFlags,
} from '#processes/spec-flow/values';
import { actorOperations, sessionLine, sessionTools } from '#processes/spec-flow/api';
import { RUNNERS, type RowStatus, type Sequences, subjectTraceMetadata } from '#engine/values';
import type { StateCodec } from '#engine/storage';
import { sequencesAfter } from '#engine/reducers';
import { specFlowPorts } from '#command-line/start-up';
import { scratchFlow } from '../flow-record/scratch-flow.fixture.ts';
import { specOf } from '#adapters/spec-files';
import { extensionLine, limitReason, type LimitKind } from '#processes/spec-flow/values';
import { ACCEPTED_RISK_LINE } from '#adapters/model-agent';
import { ended, ScriptedTerminal, scriptedLaunch, type Script } from './actor-script.fixture.ts';
import { keptSliceLines } from '#processes/spec-flow/reducers';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { localRunHost, type LocalWiring as RunWiring } from '#command-line/start-up';
import { useHost } from '#bridges/workflow-host';
import { specRunWorkflows } from '#command-line/start-up';
import { progressLine, progressLogPath, readProgressLine } from '#adapters/progress-log-file';
import { actorSettingsSchema, configurationSchema, environmentValues, REPOSITORY_FILE_NAME, userFile } from '#adapters/settings-files';
import { decideStop } from '#processes/spec-flow/rules';
import { AGENT_ID_PREFIX, CONTEXT_ATTRIBUTES, CONTEXT_METRIC, HEARTBEAT, lastEventName, EVENT_METADATA, subjectTraceId } from '#bridges/trace-export';
import { SecretRedactor } from '#lib/secret-redaction';
import { noteLockPath } from '#adapters/note-write-lock';
import type { RowCopy } from './open-row-copies/row-redaction.ts';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { claimExecution } from '#engine/api';
import { SystemClock } from '#lib/clock';
import { launchedRunners } from './launched-runners.fixture.ts';
import { xdgFolders } from '#lib/xdg-folders';

const { specRun } = await specRunWorkflows();

const CORPORA = join(import.meta.dirname, 'corpora');
const OWNER_COPIES = join(import.meta.dirname, 'open-row-copies');
const SESSION_KEY = 'sessionId';
const STAND_IN_SESSION_PREFIX = '00000000-0000-4000-8000-';
const KEPT_TEXTS: ReadonlySet<string> = new Set(['<redacted text>', '<notes folder>', '<worktree>', '<vault name>']);
const PLAIN_TEXT_KEYS: ReadonlySet<string> = new Set([
  'runId',
  'specId',
  'status',
  'actor',
  'step',
  'stop',
  'kind',
  'owner',
  'noteActor',
  'note',
  'role',
  'tool',
  'inputHash',
  'checkedAt',
  'postmortem',
  'notesBackend',
  'mastraRunId',
  'openQuestions',
  'id',
  'recommended',
]);
const STAND_IN_HOME = '/stand-in-home';
const MAP_KEYS = new Set(['sessions', 'checkedCounts', 'findings']);
const ADDED_TABLES = ['research_snapshots', 'coding_snapshots'] as const;
const RUN_COLUMNS = ['run_id', 'spec_id', 'status', 'pid', 'data', 'updated_at'];
const KEY_ROW: StateCodec<string> = { encode: (key) => ({ id: `${key}-run`, key, status: 'ended', pid: 1, data: '{}' }), decode: (data) => data };
const ACTOR_WORD = new RegExp(`^(${ACTORS.join('|')})\\b`);

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-stored-names-')));
  folders.push(folder);
  return folder;
}

function databaseStores(url: string): DatabaseExecutionStores {
  return new DatabaseExecutionStores({ url, redactor: new SecretRedactor(), clock: new SystemClock() });
}

function corpusText(name: string): string {
  return readFileSync(join(CORPORA, name), 'utf8');
}

function corpusLines(name: string): string[] {
  return corpusText(name).trimEnd().split('\n');
}

function corpusRow(): RunSnapshot {
  return JSON.parse(corpusText('run-row.json')) as RunSnapshot;
}

function keyPaths(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => keyPaths(item, `${path}[]`));
  if (typeof value !== 'object' || value === null) return [];
  if (MAP_KEYS.has(path)) return Object.values(value).flatMap((item) => keyPaths(item, `${path}.*`));
  return Object.entries(value).flatMap(([key, item]) => {
    const keyPath = path === '' ? key : `${path}.${key}`;
    return [keyPath, ...keyPaths(item, keyPath)];
  });
}

function ownerCopies(): RowCopy[] {
  return readdirSync(OWNER_COPIES)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(OWNER_COPIES, file), 'utf8')) as RowCopy);
}

function keyedTexts(value: unknown, key = ''): [string, string][] {
  if (typeof value === 'string') return [[key, value]];
  if (Array.isArray(value)) return value.flatMap((item) => keyedTexts(item, key));
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([inner, item]) => keyedTexts(item, inner));
}

function unredactedKeys(copy: RowCopy): string[] {
  return keyedTexts(copy.data)
    .filter(([key, text]) => (key === SESSION_KEY ? !text.startsWith(STAND_IN_SESSION_PREFIX) : !PLAIN_TEXT_KEYS.has(key) && !KEPT_TEXTS.has(text)))
    .map(([key]) => `${copy.spec_id} ${key}`);
}

function sortedUnique(names: string[]): string[] {
  return [...new Set(names)].sort();
}

function settingsKeys(schema: z.ZodType, path = ''): string[] {
  if (schema instanceof z.ZodOptional) return settingsKeys(schema.unwrap() as z.ZodType, path);
  if (schema instanceof z.ZodRecord) return settingsKeys(schema.valueType as z.ZodType, `${path}.*`);
  if (!(schema instanceof z.ZodObject)) return [];
  return Object.entries(schema.shape as Record<string, z.ZodType>).flatMap(([key, child]) => {
    const keyPath = path === '' ? key : `${path}.${key}`;
    const below = settingsKeys(child, keyPath);
    return below.length === 0 ? [keyPath] : below;
  });
}

function logForm(line: string): string {
  if (!LOG_LINE.test(line)) return `undated: ${line}`;
  const text = lineText(line);
  const head = text.split(': ')[0] ?? text;
  return head.replace(ACTOR_WORD, '<actor>');
}

function extended(kind: LimitKind, attempts: string): string {
  const extension = extensionLine(kind, attempts);
  return extension.kind === 'extension' ? extension.line : extension.message;
}

function stoppedWithoutPush(): string {
  const decision = decideStop('public-push', 'the branch needs a push', { kind: 'agent-lists' });
  return decision.kind === 'listed' ? decision.logLine : decision.reply;
}

function runWiring(record: FakeFlowRecord, script?: Script): void {
  const folder = scratchFolder();
  const wired: RunWiring = {
    store: memoryRunStore(),
    claims: standInRunDeps(folder).claims,
    stateFolder: folder,
    terminal: new ScriptedTerminal(),
    processes: new ActorProcesses(),
    launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
    env: {},
    claudePath: '',
    actorServer: () => ({}) as McpServerConfig,
    permissionMinutes: 10,
    stallMinutes: 30,
    taskMinutes: 60,
    notesBackend: 'obsidian',
    notesFolder: '/notes/Manager',
    vaultName: 'Manager',
    languages: { owner: 'en', record: 'en', knowledge: 'en' },
    progress: () => ({ event: () => {}, hold: () => {}, release: () => {} }),
    hosts: () => ({ runOpened: async () => {}, stepStarted: async () => {} }),
    sshAgents: { start: async () => '', stop: async () => {}, stopAll: async () => {}, stopStale: async () => [] },
    sshKey: async () => '',
    policy: standInRunDeps(folder).policy,
    adapters: standInRunDeps(folder).adapters,
    redactor: new SecretRedactor(),
    today: () => '2026-12-03',
    record: async () => record,
    runners: launchedRunners(scriptedLaunch(record, [], script)),
    worktrees: () => ({ ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) }),
    specText: async () => record.specText(),
  };
  useHost(async () => localRunHost(wired));
}

async function startWorkflow(specId: string, kind: 'start' | 'resume'): Promise<void> {
  const mastra = new Mastra({ workflows: { specRun }, logger: false });
  const run = await mastra.getWorkflow('specRun').createRun();
  await run.start({ inputData: { specId, kind } });
}

async function writtenLogLines(record: FakeFlowRecord): Promise<string[]> {
  const notes = await Promise.all(ACTORS.map(async (actor) => logLines(await record.noteText(actor))));
  return [...notes.flat(), ...(await record.specLog())];
}

async function suspendedAndResumedRun(): Promise<FakeFlowRecord> {
  const record = fakeFlowRecord('ZZ-1');
  let blocked = false;
  runWiring(record, async (act) => {
    if (act.step.noteActor !== 'architect' || act.step.step !== 'work' || blocked) return undefined;
    blocked = true;
    await act.log('work started');
    await act.stop({ stop: 'blocks', detail: 'the plan needs a decision' });
    return ended();
  });
  await startWorkflow('ZZ-1', 'start');
  await startWorkflow('ZZ-1', 'resume');
  return record;
}

describe('stored names', () => {
  it('the database files: spec-run.db and observability.duckdb in the state folder, and <ID>.progress.log beside them', () => {
    const places = runStatePlaces(xdgFolders({}, STAND_IN_HOME).state);
    const files = [places.store, places.storeUrl, places.observability, progressLogPath(places.folder, 'ZZ-1')];

    expect(files).toEqual([
      '/stand-in-home/.local/state/spec-run/spec-run.db',
      'file:/stand-in-home/.local/state/spec-run/spec-run.db',
      '/stand-in-home/.local/state/spec-run/observability.duckdb',
      '/stand-in-home/.local/state/spec-run/ZZ-1.progress.log',
    ]);
  });

  it('the table spec_run_snapshots and its columns', async () => {
    const url = `file:${join(scratchFolder(), 'spec-run.db')}`;
    const stores = databaseStores(url);
    await runStoreOf(stores).save(freshSnapshot('ZZ-1', false, 'ZZ-1-run'));
    stores.close();
    const client = createClient({ url });

    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    const columns = await client.execute('PRAGMA table_info(spec_run_snapshots)');
    client.close();

    expect(tables.rows.map((row) => row.name)).toEqual(['spec_run_snapshots']);
    expect(columns.rows.map((row) => row.name)).toEqual(['run_id', 'spec_id', 'status', 'pid', 'data', 'updated_at']);
  });

  it('the tables research_snapshots and coding_snapshots that slice 14 adds, each with the columns of spec_run_snapshots', async () => {
    const url = `file:${join(scratchFolder(), 'spec-run.db')}`;
    const stores = databaseStores(url);
    await runStoreOf(stores).save(freshSnapshot('ZZ-1', false, 'ZZ-1-run'));
    for (const table of ADDED_TABLES) await stores.open(table, KEY_ROW).save('ZZ-1');
    stores.close();
    const client = createClient({ url });

    const tables = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    const columns = await Promise.all(ADDED_TABLES.map((table) => client.execute(`PRAGMA table_info(${table})`)));
    client.close();

    expect(tables.rows.map((row) => row.name)).toEqual(['coding_snapshots', 'research_snapshots', 'spec_run_snapshots']);
    expect(columns.map((info) => info.rows.map((row) => row.name))).toEqual([RUN_COLUMNS, RUN_COLUMNS]);
  });

  it('the JSON keys of a new run row', async () => {
    const url = `file:${join(scratchFolder(), 'spec-run.db')}`;
    const stores = databaseStores(url);
    await runStoreOf(stores).save(freshSnapshot('ZZ-1', false, 'ZZ-1-run'));
    stores.close();
    const client = createClient({ url });

    const stored = await client.execute('SELECT data FROM spec_run_snapshots');
    client.close();

    expect(Object.keys(JSON.parse(String(stored.rows[0]?.data)) as object)).toEqual([
      'runId',
      'specId',
      'status',
      'pid',
      'actor',
      'step',
      'openQuestions',
      'queue',
      'sessions',
      'writtenLines',
      'checkedAt',
      'checkedCounts',
      'auto',
      'findings',
      'postmortem',
    ]);
  });

  it('the key runName that SF-8 adds to a run row, stored under that name and read back', async () => {
    const url = `file:${join(scratchFolder(), 'spec-run.db')}`;
    const stores = databaseStores(url);
    const store = runStoreOf(stores);
    await store.save({ ...freshSnapshot('ZZ-1', false, 'ZZ-1-run'), runName: 'fix login' });
    const client = createClient({ url });

    const stored = await client.execute('SELECT data FROM spec_run_snapshots');
    const read = await store.latest('ZZ-1');
    client.close();
    stores.close();

    expect({ stored: (JSON.parse(String(stored.rows[0]?.data)) as { runName?: unknown }).runName, read: read?.runName }).toEqual({ stored: 'fix login', read: 'fix login' });
  });

  it('the JSON keys of a stored run row of the corpus read back, and its status line names them', async () => {
    const row = corpusRow();
    const stores = databaseStores(`file:${join(scratchFolder(), 'spec-run.db')}`);
    const store = runStoreOf(stores);
    await store.save(row);

    const read = await store.latest(row.specId);
    stores.close();

    expect(read).toEqual(row);
    expect(sortedUnique(keyPaths(read))).toEqual([
      'actor',
      'auto',
      'checkedAt',
      'checkedCounts',
      'findings',
      'mastraRunId',
      'notesBackend',
      'notesFolder',
      'openQuestions',
      'pid',
      'postmortem',
      'postmortemEntry',
      'queue',
      'queue[].detail',
      'queue[].inputHash',
      'queue[].kind',
      'queue[].noteActor',
      'queue[].owner',
      'queue[].questions',
      'queue[].questions[].id',
      'queue[].questions[].kind',
      'queue[].questions[].options',
      'queue[].questions[].options[].key',
      'queue[].questions[].options[].label',
      'queue[].questions[].recommended',
      'queue[].sessionId',
      'queue[].title',
      'queue[].tool',
      'runId',
      'sessions',
      'sessions.*.done',
      'sessions.*.noteActor',
      'sessions.*.role',
      'sessions.*.sessionId',
      'sessions.*.worktree',
      'slicesJoined',
      'specId',
      'status',
      'step',
      'stop',
      'stopDetail',
      'vaultName',
      'writtenLines',
      'writtenLines[].line',
      'writtenLines[].note',
    ]);
    expect(statusLine(row, row.status)).toBe('ZZ-2 suspended, actor architect, step work, stop blocks: the plan needs a decision, open questions Q1 (run ZZ-2-mxdg8r64-4242, pid 4242)');
  });

  it('the sequences record that slice 10 adds: its keys and the close item names', () => {
    const sequences = Object.values(CLOSE_ITEM).reduce<Sequences | undefined>(
      (record, item) => sequencesAfter(record, { kind: 'item-done', sequence: CLOSE_SEQUENCE, item, facts: { [CLOSE_FACT.closedLine]: 'closed' } }),
      undefined,
    );

    const stored = JSON.parse(JSON.stringify({ sequences })) as unknown;

    expect({ keys: sortedUnique(keyPaths(stored)), items: sequences?.[CLOSE_SEQUENCE]?.done }).toEqual({
      keys: ['sequences', 'sequences.close', 'sequences.close.done', 'sequences.close.facts', 'sequences.close.facts.closedLine'],
      items: ['close-turn', 'spec-closed', 'card-done', 'summary-deleted', 'postmortem-turn', 'spec-committed', 'pull-request', 'worktree-closed'],
    });
  });

  it('the archive answers and the archive item that slice 12 adds to the close sequence', () => {
    const read = sequencesAfter(undefined, { kind: 'facts-read', sequence: CLOSE_SEQUENCE, facts: { [ARCHIVE_FACT.chosen]: true, [ARCHIVE_FACT.place]: SPEC_KIT.archivePlace } });
    const sequences = sequencesAfter(read, { kind: 'item-done', sequence: CLOSE_SEQUENCE, item: SPEC_KIT.archive, facts: {} });

    const stored = JSON.parse(JSON.stringify({ sequences })) as unknown;

    expect({ keys: sortedUnique(keyPaths(stored)), items: sequences[CLOSE_SEQUENCE]?.done }).toEqual({
      keys: ['sequences', 'sequences.close', 'sequences.close.done', 'sequences.close.facts', 'sequences.close.facts.archiveChosen', 'sequences.close.facts.archivePlace'],
      items: ['spec-kit-archive'],
    });
  });

  it('the run statuses: five of 4b9efb0 and ended, which slice 0 adds', () => {
    expectTypeOf<RowStatus>().toEqualTypeOf<'running' | 'suspended' | 'success' | 'failed' | 'interrupted' | 'ended'>();
  });

  it('the run lock: locks/<ID>.lock in the state folder, with its pid and owner files', async () => {
    const folder = scratchFolder();

    const claim = await claimExecution(standInRunDeps(folder).claims, memoryRunStore(), 'ZZ-1', 'start');
    const lock = join(folder, 'locks', 'ZZ-1.lock');
    const held = { locks: readdirSync(join(folder, 'locks')), files: readdirSync(lock).sort(), pid: readFileSync(join(lock, 'pid'), 'utf8') };
    const owner = readFileSync(join(lock, 'owner'), 'utf8');
    if (claim.kind === 'claimed') claim.release();

    expect(held).toEqual({ locks: ['ZZ-1.lock'], files: ['owner', 'pid'], pid: String(process.pid) });
    expect(owner).toBe(claim.kind === 'claimed' ? claim.id : 'refused');
  });

  it('the board lock: an empty folder board-<vault>.lock in SPEC_LOCK_DIR or ~/.cache/spec-flow, beside the note locks', async () => {
    const folder = scratchFolder();
    const home = scratchFolder();
    const commands = { run: async () => '' };
    const placed = await specFlowPorts({ commands, cwd: folder, env: { SPEC_LOCK_DIR: folder, SPEC_VAULT: 'Work' }, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });
    const homed = await specFlowPorts({ commands, cwd: folder, env: { HOME: home }, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });

    const placedInside = await placed.locks.board(async () => readdirSync(join(folder, 'board-Work.lock')));
    const homedInside = await homed.locks.board(async () => readdirSync(join(home, '.cache', 'spec-flow', 'board-Manager.lock')));

    expect([placedInside, homedInside]).toEqual([[], []]);
    expect(noteLockPath({ folder, vault: 'Work' }, 'Tickets/ZZ-1/01-analyst.md')).toBe(join(folder, 'notes-Work', 'Tickets%2FZZ-1%2F01-analyst.md.lock'));
  });

  it('the workflow id specRun, its input keys, every step id and the step input key runKey', () => {
    const steps = specRun.steps as unknown as Record<string, { inputSchema: z.ZodObject; steps?: Record<string, unknown> }>;

    const names = {
      id: specRun.id,
      input: Object.keys((specRun.inputSchema as z.ZodObject).shape),
      steps: Object.keys(steps),
      developerSteps: Object.keys(steps.developer?.steps ?? {}),
      roundKeys: Object.keys(steps.analyst?.inputSchema.shape ?? {}),
    };

    expect(names).toEqual({
      id: 'specRun',
      input: ['specId', 'kind', 'auto', 'autonomy', 'acceptLines', 'answers'],
      steps: ['claim', 'analyst', 'researcher', 'architect', 'developer', 'qa', 'close', 'postmortem'],
      developerSteps: ['developer-lead', 'developer-slice', 'developer-join'],
      roundKeys: ['status', 'stop', 'detail', 'message', 'reason', 'specId', 'runKey', 'developerBehind'],
    });
  });

  it('the telemetry keys, event names, agent ids and the trace id of a spec', () => {
    const keys = {
      runEvent: EVENT_METADATA,
      heartbeat: HEARTBEAT,
      ended: lastEventName({ status: 'success' }),
      suspended: lastEventName({ status: 'suspended', stop: 'blocks' }),
      specId: subjectTraceMetadata(SPEC_TRACE_KEY, 'ZZ-1'),
      context: CONTEXT_ATTRIBUTES,
      metric: CONTEXT_METRIC,
      agentIdPrefix: AGENT_ID_PREFIX,
      traceId: subjectTraceId('ZZ-1', '/work/repository'),
    };

    expect(keys).toEqual({
      runEvent: { event: 'specRunEvent', liveness: 'specRunLiveness', status: 'specRunStatus' },
      heartbeat: 'heartbeat',
      ended: 'run ended',
      suspended: 'run suspended: blocks',
      specId: { specRunSpecId: 'ZZ-1' },
      context: { used: 'contextUsedTokens', window: 'contextWindowTokens', limit: 'contextLimitTokens' },
      metric: 'spec_run_context_used_tokens',
      agentIdPrefix: 'spec-run-',
      traceId: 'dda0549d4c3a9ff55c840baf59bcb062',
    });
  });

  it('the settings keys, their files and their environment variables', () => {
    const variables = environmentValues({
      SPEC_RUN_STALL_MINUTES: '5',
      SPEC_RUN_TASK_MINUTES: '6',
      SPEC_RUN_PERMISSION_MINUTES: '7',
      SPEC_RUN_PERMISSIONS_START: 'ask',
      SPEC_RUN_PERMISSIONS_HIGHEST: 'auto',
      SPEC_VAULT_DIR: '/vault',
      SPEC_RUN_CLAUDE_HOME: '/claude',
      SPEC_RUN_CLAUDE_PATH: '/bin/claude',
      SPEC_RUN_MANAGED_SETTINGS: '/managed-settings.json',
    });

    const keys = {
      run: settingsKeys(configurationSchema).filter((key) => !key.startsWith('actors.')),
      actors: Object.keys(configurationSchema.shape.actors.shape),
      actor: settingsKeys(actorSettingsSchema),
    };

    expect(keys).toEqual({
      run: [
        'notes.backend',
        'notes.vault',
        'notes.folder',
        'secrets.source',
        'secrets.checkModelInput',
        'accounts.*.home',
        'docker.host',
        'machine.claudeHome',
        'machine.claudeProgram',
        'machine.obsidianSettings',
        'machine.managedSettings',
        'machine.secretFolders',
        'machine.programFolders',
        'sandbox.kind',
        'auto.waitFor',
        'telemetry.otlp.endpoint',
        'telemetry.otlp.protocol',
        'telemetry.otlp.headerSecret',
        'telemetry.heartbeatSeconds',
        'context.limitTokens',
        'context.windowTokens',
        'context.handOffGraceCalls',
        'serve.host',
        'serve.port',
        'serve.answerWaitMinutes',
        'limits.rounds',
        'limits.critics',
        'limits.reentries',
        'limits.stallMinutes',
        'limits.taskMinutes',
        'limits.permissionMinutes',
        'commits.check',
        'commits.body',
        'commits.trailers',
        'commits.noVerify',
        'language.owner',
        'language.record',
        'language.knowledge',
        'permissions.start',
        'permissions.highest',
        'environment',
        'rules.deny',
        'rules.ask',
        'rules.denyRead',
        'research.researcher.runner',
        'research.researcher.account',
        'research.researcher.model',
        'research.researcher.effort',
        'research.secondModel.runner',
        'research.secondModel.account',
        'research.secondModel.model',
        'research.secondModel.effort',
        'desk.on',
        'desk.runner',
        'desk.account',
        'desk.model',
        'desk.effort',
        'desk.stallMinutes',
        'desk.turnsPerRun',
      ],
      actors: ['analyst', 'researcher', 'architect', 'developer', 'qa', 'critic', 'close', 'postmortem'],
      actor: [
        'runner',
        'account',
        'model',
        'effort',
        'prompt.brief',
        'prompt.references',
        'tools',
        'allow',
        'deny',
        'ask',
        'sandbox.kind',
        'sandbox.write',
        'sandbox.read',
        'sandbox.denyRead',
        'sandbox.denyWrite',
        'sandbox.domains',
        'browser.hosts',
        'mcpServers',
        'plugins',
        'skills',
        'environment',
        'credentials.sshKey',
        'credentials.ghLogin',
      ],
    });
    expect([userFile(xdgFolders({}, STAND_IN_HOME).configuration), REPOSITORY_FILE_NAME]).toEqual(['/stand-in-home/.config/spec-run/config.yaml', '.spec-run.yaml']);
    expect(variables.map(({ variable, path }) => `${variable} ${path.join('.')}`)).toEqual([
      'SPEC_RUN_STALL_MINUTES limits.stallMinutes',
      'SPEC_RUN_TASK_MINUTES limits.taskMinutes',
      'SPEC_RUN_PERMISSION_MINUTES limits.permissionMinutes',
      'SPEC_RUN_PERMISSIONS_START permissions.start',
      'SPEC_RUN_PERMISSIONS_HIGHEST permissions.highest',
      'SPEC_VAULT_DIR notes.folder',
      'SPEC_RUN_CLAUDE_HOME machine.claudeHome',
      'SPEC_RUN_CLAUDE_PATH machine.claudeProgram',
      'SPEC_RUN_MANAGED_SETTINGS machine.managedSettings',
    ]);
  });

  it('the runner names', () => {
    expect(RUNNERS).toEqual(['claude-code', 'mastra-agent']);
  });

  it('the tool names of the run server and the session server', () => {
    const tools = {
      runServer: FLOW_SERVER_NAME,
      run: actorOperations.map((operation) => operation.name),
      sessionServer: SESSION_SERVER_NAME,
      session: sessionTools({ flow: scratchFlow().ports, runHolds: async () => false, runStatus: async () => '' }).map((operation) => operation.name),
    };

    expect(tools).toEqual({
      runServer: 'spec-run',
      run: [
        'spec_context',
        'note_read',
        'set_section',
        'section_line',
        'note_log',
        'summary_section',
        'ask_owner',
        'stop',
        'knowledge',
        'knowledge_topics',
        'knowledge_write',
        'final_review',
        'write_hand_off',
        'vault_page_read',
        'spec_align',
      ],
      sessionServer: 'spec-run',
      session: ['spec_new', 'board_init', 'board_sync', 'board_show', 'spec_status', 'spec_context', 'note_read', 'set_section', 'section_line', 'note_log', 'summary_section', 'knowledge', 'knowledge_topics', 'knowledge_read', 'knowledge_links'],
    });
  });

  it('the front matter line auto: true, written after mode and read back', () => {
    const { folder, ports, specRoot } = scratchFlow();
    folders.push(folder);
    const lines = withFlags(['---', 'id: ZZ-1', 'mode: session', '---'], 'run', true);
    const path = join(specRoot, 'ZZ-1-a-test.md');
    writeFileSync(path, `${lines.join('\n')}\n`);

    const spec = specOf(ports, path, readFileSync(path, 'utf8'));

    expect(lines).toEqual(['---', 'id: ZZ-1', 'mode: run', 'auto: true', '---']);
    expect(spec.auto).toBe(true);
  });

  it('the front matter line autonomy: <name>, written after auto: true and read back', () => {
    const lines = withFlags(['---', 'id: ZZ-1', 'mode: session', '---'], 'run', true, 'auto-until-architect');

    const autonomy = fieldOf(lines.join('\n'), 'autonomy');

    expect(lines).toEqual(['---', 'id: ZZ-1', 'mode: run', 'auto: true', 'autonomy: auto-until-architect', '---']);
    expect(autonomy).toBe('auto-until-architect');
  });

  it('the log lines a suspended and resumed run writes have the forms of the log line corpus', async () => {
    const corpus = new Set([...corpusLines('note-log-lines.txt'), ...corpusLines('spec-log-lines.txt')].map(logForm));
    const record = await suspendedAndResumedRun();

    const forms = sortedUnique((await writtenLogLines(record)).map(logForm));

    expect(forms.filter((form) => !corpus.has(form))).toEqual([]);
    expect(forms).toContain('run suspended');
  });

  it("today's line makers make lines of the log line corpus", () => {
    const corpus = new Set([...corpusLines('note-log-lines.txt'), ...corpusLines('spec-log-lines.txt')].map(lineText));
    const told = 'keep the old names';

    const made = [
      suspendLine({ stop: 'blocks', detail: 'the plan needs a decision' }),
      suspendLine({ stop: 'usage-limit', detail: '2026-12-04 17:00' }),
      ...keptSliceLines({ removed: [], kept: [{ slice: 'S2', path: '/work/S2', why: 'uncommitted files' }] }),
      handOffWrittenLine('developer'),
      handOffMissingLine('developer'),
      toldLine('developer', 'developer', told),
      toldLine('S1', 'developer', told),
      `${OWNER_TOLD_DELIVERED}${toldHash('developer', told)}`,
      sessionLine('set_section', 'Work'),
      missedLine({ tool: 'Bash', id: 't1' }),
      OWNER_INTERRUPTED,
      ACCEPTED_RISK_LINE,
      stoppedWithoutPush(),
      extended('critics', '2'),
      limitReason('analyst', 'critics', { kind: 'reached', count: 3, allowed: 2 }),
      limitReason('architect', 'reentries', { kind: 'reached', count: 4, allowed: 3 }, 'qa done: back to the architect'),
      ...['work', 'clarify', 'settle', 'feedback'].map((step) => requiredLine('actor', step) ?? `no line for ${step}`),
    ];

    expect(made.filter((text) => !corpus.has(text))).toEqual([]);
  });

  it('a progress line of the corpus reads and formats back byte for byte', () => {
    const lines = corpusLines('progress-lines.txt');

    const formatted = lines.map((line) => {
      const read = readProgressLine(line);
      return read === undefined ? `unread: ${line}` : progressLine({ ...read, specId: 'ZZ-1' });
    });

    expect(formatted).toEqual(lines);
  });

  it('a free-text field of an owner copy holds only the redacted text or a place mark, and every session id is a stand-in', () => {
    const copies = ownerCopies();

    const unredacted = copies.flatMap(unredactedKeys);

    expect(unredacted).toEqual([]);
  });

  it('the launch log lines', () => {
    const path = join(scratchFolder(), 'launch.log');
    const log = new LaunchLog(path, new SecretRedactor(), () => new Date(Date.UTC(2026, 11, 3, 10, 0, 0)));

    log.launched({ specId: 'ZZ-1', owner: 'developer account=default', runPid: 4242, pid: 4343, args: ['--output-format', 'stream-json', '--permission-mode', 'default'] }, 'stub-session-1');
    log.contextRead('ZZ-1', 'analyst', ['.specify/memory/constitution.md', '.specify/specs/plan.md']);
    log.ended('ZZ-1', 'stub-session-1', 0.0123);
    log.ended('ZZ-1', 'stub-session-1', undefined);

    expect(readFileSync(path, 'utf8')).toBe(corpusText('launch-log-lines.txt'));
  });
});
