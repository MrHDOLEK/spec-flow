export const LAYERS = ['descriptions', 'values', 'storage', 'reducers', 'rules', 'io', 'operators', 'planning', 'runtime', 'api', 'dsl'] as const;

export type Layer = (typeof LAYERS)[number];

export type CheckId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 19;

export const GENERIC_LIBRARIES = [
  'pipeline',
  'write-sequence',
  'command-contract',
  'command-help',
  'similar-names',
  'scope-registry',
  'deadline-waits',
  'resource-scope',
  'markdown-sections',
  'layered-settings',
  'shell-words',
  'regex-literal',
  'error-text',
  'secret-redaction',
  'version-order',
  'child-environment',
  'install-root',
  'clock',
  'spawned-programs',
  'git-commands',
  'folder-lock',
  'text-files',
] as const;

export const PURE_LIBRARIES = [
  'pipeline',
  'write-sequence',
  'regex-literal',
  'shell-words',
  'markdown-sections',
  'similar-names',
  'layered-settings',
  'error-text',
  'version-order',
  'secret-redaction',
] as const;

export const PROCESSES = ['spec-flow', 'research', 'coding'] as const;

export const MACHINE_UPKEEP = ['machine-install', 'agent-accounts', 'settings-editing', 'notes-maintenance'] as const;

export const ADAPTERS = [
  'coding-agent',
  'model-agent',
  'notes-vault-plugin',
  'notes-folder',
  'note-write-lock',
  'spec-files',
  'execution-store-database',
  'notes-search-index',
  'vault-knowledge',
  'version-history',
  'test-command',
  'secret-store',
  'settings-files',
  'prompt-files',
  'progress-log-file',
  'key-agent',
  'agent-browser',
  'terminal-panels',
  'agent-accounts',
  'context-windows-file',
  'call-target-facts',
  'scratch-folders',
  'machine-parts',
  'note-lint',
  'run-server-client',
  'skill-files',
  'spec-kit-files',
] as const;

export const BRIDGES = ['workflow-host', 'trace-export', 'agent-tool-server', 'terminal-view'] as const;

export const COMMAND_LINE_PARTS = ['commands', 'views', 'run-server-routes', 'start-up'] as const;

export const ROOTS = {
  library: 'src/lib',
  engine: 'src/core/process-engine',
  process: 'src/processes',
  upkeep: 'src/machine-upkeep',
  adapter: 'src/adapters',
  bridge: 'src/bridges',
  commandLine: 'src/command-line',
} as const;

export type PackageKind = keyof typeof ROOTS;

export type PackageRow = { readonly kind: PackageKind; readonly rank: number; readonly layered: boolean; readonly reason: string };

export const PACKAGES: readonly PackageRow[] = [
  { kind: 'library', rank: 0, layered: false, reason: 'one generic library each, with no engine word and no process word' },
  { kind: 'engine', rank: 1, layered: true, reason: 'the engine plans and runs any process definition' },
  { kind: 'process', rank: 2, layered: true, reason: 'one process definition each, never importing another process' },
  { kind: 'upkeep', rank: 2, layered: false, reason: 'setup and upkeep of this computer, outside any execution' },
  { kind: 'adapter', rank: 3, layered: true, reason: 'one outside program, store or file format each' },
  { kind: 'bridge', rank: 4, layered: false, reason: 'one outside framework each that hosts or observes the engine' },
  { kind: 'commandLine', rank: 5, layered: false, reason: 'words in, one service call, a view out, and the start-up root' },
];

export const ENTRY_FILES = ['src/cli.ts', 'src/mastra/index.ts'] as const;

export const LEGACY_ENGINE = 'src/mastra/workflows';

export const START_UP = `${ROOTS.commandLine}/start-up`;

export type Place = { readonly path: string; readonly reason: string; readonly fileNames?: string };

export const OUTSIDE_PLACES: readonly Place[] = [
  { path: 'src/import-guard', reason: 'the checks of the places and this map' },
  { path: 'src/extension-scenarios', reason: 'the seven extension scenario tests' },
  { path: 'src/run-continuity', reason: 'the safety net of stored names and open rows, which never moves' },
  { path: 'src/cli.ts', reason: 'the entry file of the launcher' },
  { path: 'src/mastra/index.ts', reason: 'the entry file of the workflow tool' },
  { path: 'src', fileNames: '[^/]+\\.(test|fixture|setup)\\.ts', reason: 'the tests of the entry files and the set-up of the test run' },
  { path: LEGACY_ENGINE, reason: 'the legacy engine, until slice 13 empties it' },
  { path: 'scripts', reason: 'one-time and install tools' },
  { path: 'bin', reason: 'the launcher and its tests' },
];

export type DeclaredEdge = { readonly from: string; readonly to: string };

export const DECLARED_EDGES: readonly DeclaredEdge[] = [
  { from: 'src/bridges/workflow-host', to: 'src/bridges/trace-export' },
  { from: 'src/adapters/notes-folder', to: 'src/adapters/note-write-lock' },
  { from: 'src/lib/git-commands', to: 'src/lib/spawned-programs' },
  { from: 'src/lib/folder-lock', to: 'src/lib/clock' },
  { from: 'src/lib/spawned-programs', to: 'src/lib/clock' },
  { from: 'src/lib/deadline-waits', to: 'src/lib/clock' },
  { from: 'src/lib/command-help', to: 'src/lib/similar-names' },
  { from: 'src/lib/secret-redaction', to: 'src/lib/regex-literal' },
];

const PURE_ONLY: readonly string[] = PURE_LIBRARIES;
const ANY_LIBRARY: readonly string[] = GENERIC_LIBRARIES;

export const LAYER_LIBRARY_PERMITS: Readonly<Record<Layer, readonly string[]>> = {
  descriptions: PURE_ONLY,
  values: PURE_ONLY,
  storage: PURE_ONLY,
  reducers: PURE_ONLY,
  rules: PURE_ONLY,
  io: ANY_LIBRARY,
  operators: ANY_LIBRARY,
  planning: PURE_ONLY,
  runtime: ANY_LIBRARY,
  api: ANY_LIBRARY,
  dsl: ANY_LIBRARY,
};

export const ENGINE_NODE_MODULES = ['path', 'crypto'] as const;

export type NpmRow = { readonly packages: readonly string[]; readonly places: readonly string[] };

const ZOD_PLACES = [
  ...LAYERS.filter((layer) => layer !== 'descriptions').map((layer) => `${ROOTS.engine}/${layer}`),
  ROOTS.process,
  ROOTS.adapter,
  'src/bridges/workflow-host',
  'src/command-line/run-server-routes',
];

export const NPM_ROWS: readonly NpmRow[] = [
  { packages: ['zod'], places: ZOD_PLACES },
  { packages: ['@mastra/core', '@mastra/libsql', '@mastra/hono', 'hono', '@hono/node-server'], places: ['src/bridges/workflow-host'] },
  { packages: ['@mastra/core', '@mastra/observability', '@mastra/otel-exporter', '@mastra/duckdb', '@opentelemetry/exporter-trace-otlp-grpc', '@opentelemetry/exporter-trace-otlp-http', '@opentelemetry/exporter-trace-otlp-proto'], places: ['src/bridges/trace-export'] },
  { packages: ['@mastra/mcp', '@modelcontextprotocol/sdk'], places: ['src/bridges/agent-tool-server'] },
  { packages: ['@earendil-works/pi-tui', 'string-width'], places: ['src/bridges/terminal-view'] },
  { packages: ['@anthropic-ai/claude-agent-sdk', '@mastra/claude'], places: ['src/adapters/coding-agent'] },
  { packages: ['@mastra/core', '@mastra/mcp', '@mastra/docker', '@modelcontextprotocol/sdk'], places: ['src/adapters/model-agent'] },
  { packages: ['@mastra/agent-browser', '@modelcontextprotocol/sdk'], places: ['src/adapters/agent-browser'] },
  { packages: ['@modelcontextprotocol/sdk'], places: ['src/adapters/notes-vault-plugin'] },
  { packages: ['@libsql/client'], places: ['src/adapters/execution-store-database', 'src/adapters/notes-search-index'] },
  { packages: ['markdownlint'], places: ['src/adapters/note-lint'] },
  { packages: ['yaml'], places: ['src/adapters/settings-files', 'src/adapters/spec-files', 'src/command-line/commands'] },
  { packages: ['string-width'], places: ['src/lib/markdown-sections', 'src/lib/command-help', 'src/command-line/views'] },
];

export const TEST_FILE_NAMES = '\\.(test|fixture|setup|contract)\\.ts$';

export const TEST_RUNNER_PACKAGE = 'vitest';

export type LegacyLayer = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type LegacyUnit = {
  readonly path: string;
  readonly layer?: LegacyLayer;
  readonly mayNotImport?: readonly string[];
  readonly importsNoUnit?: boolean;
};

export const LEGACY_UNITS: readonly LegacyUnit[] = [
  { path: 'src/cli.ts', layer: 1 },
  { path: 'src/cli', layer: 1, mayNotImport: ['src/cli.ts'] },
  { path: 'src/machine-setup', layer: 1, mayNotImport: ['src/cli.ts', 'src/cli'] },
  { path: 'src/session-server', layer: 1, mayNotImport: ['src/cli.ts'] },
  { path: 'src/run-server', layer: 1, mayNotImport: ['src/cli.ts'] },
  { path: 'src/mastra/index.ts', layer: 1, mayNotImport: ['src/cli.ts'] },
  { path: 'src/mastra/run-wiring.ts', layer: 1, mayNotImport: ['src/cli.ts', 'src/mastra/index.ts'] },
  { path: 'src/mastra/store-path.ts', layer: 1, mayNotImport: ['src/session-server', 'src/mastra/index.ts', 'src/mastra/run-wiring.ts'] },
  { path: 'src/mastra' },
  { path: LEGACY_ENGINE, layer: 2 },
  { path: 'src/actor-launch', layer: 3 },
  { path: 'src/actor-callbacks', layer: 3 },
  { path: 'src/actor-profiles', layer: 3 },
  { path: 'src/actor-prompts', layer: 3 },
  { path: 'src/actor-ssh-agent', layer: 3 },
  { path: 'src/actor-browser', layer: 3 },
  { path: 'src/mastra-agent-runner', layer: 3 },
  { path: 'src/owner-prompts', layer: 3, mayNotImport: ['src/actor-launch'] },
  { path: 'src/flow-order', layer: 3, mayNotImport: ['src/loop-limits'] },
  { path: 'src/loop-limits', layer: 3 },
  { path: 'src/context-meter', layer: 3 },
  { path: 'src/context-hand-off', layer: 3 },
  { path: 'src/run-progress', layer: 3 },
  { path: 'src/run-view', layer: 3 },
  { path: 'src/run-telemetry', layer: 3 },
  { path: 'src/terminal-hosts', layer: 3 },
  { path: 'src/actor-operations', layer: 4, mayNotImport: ['src/vault-flow'] },
  { path: 'src/vault-flow', layer: 4 },
  { path: 'src/flow-record', layer: 5, mayNotImport: ['src/board', 'src/knowledge', 'src/worktrees'] },
  { path: 'src/board', layer: 5, mayNotImport: ['src/worktrees'] },
  { path: 'src/knowledge', layer: 5, mayNotImport: ['src/worktrees'] },
  { path: 'src/worktrees', layer: 5 },
  { path: 'src/vault-client', layer: 6 },
  { path: 'src/notes-index', layer: 6, mayNotImport: ['src/vault-client'] },
  { path: 'src/run-configuration', layer: 6, mayNotImport: ['src/vault-client', 'src/secret-source', 'src/notes-index'] },
  { path: 'src/secret-source', layer: 6, mayNotImport: ['src/vault-client', 'src/notes-index'] },
  { path: 'src/secret-redaction', layer: 6 },
  { path: 'src/claude-accounts', layer: 6 },
  { path: 'src/flow-contracts', layer: 7, mayNotImport: ['src/run-stops', 'src/actor-transcript'] },
  { path: 'src/run-stops', layer: 7 },
  { path: 'src/actor-stream', layer: 7, mayNotImport: ['src/actor-transcript'] },
  { path: 'src/actor-transcript', layer: 7 },
  { path: 'src/folder-lock', layer: 7 },
  { path: 'src/error-text', layer: 7 },
  { path: 'src/regex-literal', layer: 7 },
  { path: 'src/cli-help', layer: 7 },
  { path: 'src/spec-id', importsNoUnit: true },
];

export const FORBIDDEN_FOLDER_EDGE: DeclaredEdge = { from: 'src/actor-callbacks', to: 'src/actor-profiles' };

export const PROCESS_WORDS = [
  'spec',
  'actor',
  'analyst',
  'researcher',
  'architect',
  'developer',
  'qa',
  'post-mortem',
  'critic',
  'owner',
  'builder',
  'note',
  'phase',
  'slice',
  'board',
  'card',
  'vault',
  'summary',
  'adr',
  'run',
] as const;

export const PROCESS_LITERAL_WORDS = [...PROCESS_WORDS, 'close', 'work', 'clarify', 'critique', 'feedback'] as const;

export const ENGINE_WORDS = [
  'process',
  'definition',
  'subject',
  'execution',
  'step',
  'task',
  'agent',
  'turn',
  'human',
  'request',
  'answer',
  'guard',
  'rule',
  'context',
  'action',
  'runner',
  'document',
  'claim',
  'plan',
] as const;

export const RUNNER_WORDS = ['claude', 'anthropic', 'mastra', 'mcp', 'bash', 'grep', 'glob', 'web-fetch', 'web-search', 'todo-write', 'notebook-edit'] as const;

export const METHOD_VERBS = ['run', 'start'] as const;

export type WordList = 'process' | 'engine' | 'runner';

export type NameRule = { readonly places: readonly string[]; readonly refused: readonly WordList[] };

export const NAME_RULES: readonly NameRule[] = [
  { places: [ROOTS.library], refused: ['process', 'engine'] },
  { places: [ROOTS.engine], refused: ['process', 'runner'] },
  { places: [ROOTS.bridge], refused: ['process'] },
];

export const STATE_WRITE_ROOTS = ['state', 'snapshot', 'execution'] as const;

export const STATE_WRITE_SCOPE: readonly string[] = Object.values(ROOTS);

export const HERITAGE_SCOPE: readonly string[] = ['src'];

export const COMPUTED_IMPORT_SCOPE: readonly string[] = ['src', 'bin', 'scripts'];

export const RUNNER_CALL_SCOPE: readonly string[] = ['src'];

export const PORT_ONLY_SCOPE: readonly string[] = [ROOTS.engine, ROOTS.process, ...PURE_LIBRARIES.map((library) => `${ROOTS.library}/${library}`)];

export const GLOBAL_PROCESS = { name: 'process', modules: ['process', 'node:process'] } as const;

export const STATE_WRITER_LAYER: Layer = 'reducers';

export const AGENT_RUNNER = { port: 'AgentRunner', method: 'start', caller: `${ROOTS.engine}/operators/agent-turn` } as const;

export type PluginCheck = {
  readonly check: CheckId;
  readonly plugin: string;
  readonly places: readonly string[];
  readonly fileNames?: readonly string[];
  readonly exceptProcessLayer?: Layer;
};

export const PLUGIN_CHECKS: readonly PluginCheck[] = [
  { check: 7, plugin: './code-patterns/clock-and-globals.grit', places: PORT_ONLY_SCOPE },
  { check: 12, plugin: './code-patterns/process-word-literals.grit', places: [ROOTS.engine, ROOTS.process], exceptProcessLayer: 'values' },
  { check: 15, plugin: './code-patterns/module-mocks.grit', places: ['src', 'bin'], fileNames: ['*.test.ts', '*.fixture.ts', '*.setup.ts', '*.contract.ts'] },
];

export const TOOL_PATHS = {
  packageScripts: 'package.json',
  knip: 'knip.json',
  typeCheck: 'tsconfig.json',
  lint: 'biome.json',
  projectHook: 'docs/specs/README.md',
  scripts: 'scripts',
} as const;
