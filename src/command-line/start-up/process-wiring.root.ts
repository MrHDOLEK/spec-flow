import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ClaimObjects, runClaims } from './run-claims.ts';
import { type FlowParts, processVaultCommands, vaultFlowParts } from './spec-flow-parts.ts';
import { installHangup } from './process-signals.ts';
import { specFlowKeyedParts } from './keyed-parts.ts';
import type { HostedMastra } from './spec-run-workflow.ts';
import { HistorySliceWorktrees, runHangup, type RunStore } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { executionStoreOf, type HumanChannel, type MeterSink, type ProgressSink } from '#engine/api';
import type { HangupDecided, HangupExit } from '#engine/runtime';
import type { SecretRedactor } from '#lib/secret-redaction';
import { systemTextClock } from '#lib/clock';
import { INSTALL_ROOT } from '#lib/install-root';
import { notesPlace, runLaunchPolicy } from './run-launch-policy.ts';
import { turnRunners } from './turn-runners.ts';
import type { LocalOpenedRun, LocalWiring } from './local-run-wiring.ts';
import { type WiringAdapters, wiringAdapters } from './wiring-adapters.ts';
import { homeOf } from './home-folder.ts';
import { runStateOf } from './run-state.ts';
import { RunPrinters } from './run-printers.ts';
import { deskParts } from './desk-launch.ts';
import { type ViewTexts, viewTexts } from './execution-views.ts';
import type { StderrRoute } from './stderr-route.ts';

type RunConfiguration = import('#adapters/settings-files').RunConfiguration;
type SecretSource = import('#adapters/secret-store').SecretSource;
type ContextLimitPlace = import('#adapters/coding-agent').ContextLimitPlace;
type ProgressRows = import('#adapters/progress-log-file').ProgressRows;
type DatabaseExecutionStores = import('#adapters/execution-store-database').DatabaseExecutionStores;
type CollectorExporter = import('#bridges/trace-export').CollectorExporter;

export class StaleLines {
  readonly #fallback: (line: string) => void;
  #to: (line: string) => void;

  constructor(fallback: (line: string) => void = (line) => process.stderr.write(`${line}\n`)) {
    this.#fallback = fallback;
    this.#to = fallback;
  }

  write(line: string): void {
    this.#to(line);
  }

  route(to: (line: string) => void): () => void {
    this.#to = to;
    return () => {
      this.#to = this.#fallback;
    };
  }
}

export type FlowPartsPlace = { cwd?: string; pluginUrl?: string; stale?: StaleLines; redactor: SecretRedactor };

function rememberedSecrets(source: SecretSource, redactor: SecretRedactor): SecretSource {
  const remembered = async (name: string, value: Promise<string>): Promise<string> => {
    const text = await value;
    redactor.remember(name, text);
    return text;
  };
  return {
    get kind() {
      return source.kind;
    },
    secret: (name) => remembered(name, source.secret(name)),
    sshKey: (name) => remembered(name, source.sshKey(name)),
  };
}

function flowPartsOf(env: NodeJS.ProcessEnv, place: FlowPartsPlace, { settingsFiles, secretStore }: Pick<WiringAdapters, 'settingsFiles' | 'secretStore'>): FlowParts {
  const cwd = place.cwd ?? process.cwd();
  const stale = place.stale;
  const home = homeOf(env);
  const configuration = () => settingsFiles.loadConfiguration({ home, cwd, env }).configuration;
  const commands = processVaultCommands({
    env,
    cwd,
    key: secretStore.vaultKeyReader(rememberedSecrets(secretStore.lazySecretSource({ env, home, kind: () => configuration().secrets.source }), place.redactor)),
    configuration,
    pluginUrl: place.pluginUrl,
    stale: stale ? (line) => stale.write(line) : undefined,
  });
  return vaultFlowParts({ commands, cwd, env, notes: () => configuration().notes });
}

export async function processFlowParts(env: NodeJS.ProcessEnv, place: FlowPartsPlace, adapters?: WiringAdapters): Promise<FlowParts> {
  return flowPartsOf(env, place, adapters ?? (await wiringAdapters()));
}

export function repositoryPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPEC_RUN_REPOSITORY ?? INSTALL_ROOT;
}

export type WiringOptions = {
  objects: ClaimObjects;
  parts?: FlowParts;
  redactor: SecretRedactor;
  meter?: MeterSink;
  terminal?: HumanChannel;
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  print?: (line: string) => void;
  stale?: StaleLines;
  hangupExit?: HangupExit;
  hangupDecided?: HangupDecided;
  adapters?: WiringAdapters;
  printers?: RunPrinters;
};

export type ProcessWiring = LocalWiring & {
  store: RunStore;
  stores: DatabaseExecutionStores;
  storeUrl: string;
  secretNames: string[];
  configuration: RunConfiguration;
  terminal: HumanChannel;
  printers: RunPrinters;
};

function contextLimitPlace(configuration: RunConfiguration, stateFolder: string, { contextWindowsFile }: Pick<WiringAdapters, 'contextWindowsFile'>): ContextLimitPlace {
  const windows = new contextWindowsFile.FileModelWindows(contextWindowsFile.contextWindowsPath(stateFolder));
  return {
    limitTokens: configuration.context.limitTokens,
    windowTokens: configuration.context.windowTokens,
    graceCalls: configuration.context.handOffGraceCalls,
    windows: (account) => contextWindowsFile.accountWindows(windows, account),
  };
}

const STATE_SIGN_APP = 'spec-run';

export type RunViewParts = ViewTexts & { readonly route?: StderrRoute | undefined; readonly logged?: ((line: string) => void) | undefined };

export async function runTerminal(redactor: SecretRedactor, parts: RunViewParts = {}): Promise<HumanChannel> {
  const { terminalLineChannel, terminalView, ViewChannel } = await import('#bridges/terminal-view');
  const { lineOrigin } = await import('#adapters/progress-log-file');
  if (!(process.stdin.isTTY && process.stdout.isTTY)) return terminalLineChannel(redactor);
  const shown: { channel?: HumanChannel } = {};
  const { route, logged } = parts;
  const routed = route === undefined || logged === undefined ? {} : route.routedView({ logged, show: (line) => shown.channel?.print?.(line) });
  shown.channel = new ViewChannel({ view: terminalView({ promptLine: true, redactor, lineOrigin, app: STATE_SIGN_APP, ...viewTexts(parts), ...routed }) });
  return shown.channel;
}

export async function ownerLines(redactor: SecretRedactor): Promise<HumanChannel> {
  const { absentLineChannel, terminalLineChannel } = await import('#bridges/terminal-view');
  return process.stdin.isTTY && process.stdout.isTTY ? terminalLineChannel(redactor) : absentLineChannel(redactor);
}

function shownProgress(terminal: HumanChannel, rows: ProgressRows, print: ((line: string) => void) | undefined, adapters: Pick<WiringAdapters, 'terminalView' | 'progressLogFile'>): (line: string, specId: string) => void {
  if (!print && terminal instanceof adapters.terminalView.ViewChannel) return adapters.progressLogFile.showProgress(terminal, rows);
  const shown = print ?? ((line: string) => process.stdout.write(`${line}\n`));
  return (line, specId) => {
    rows.take(line, specId);
    shown(line);
  };
}

function unheld(printer: ProgressSink): ProgressSink {
  return { event: (event) => printer.event(event), hold: () => {}, release: () => {} };
}

export type StoredRuns = Pick<ProcessWiring, 'store' | 'stores' | 'storeUrl' | 'claims' | 'stateFolder'>;

function storedRuns(options: Pick<WiringOptions, 'objects' | 'redactor' | 'env' | 'home'>, { executionStoreDatabase }: Pick<WiringAdapters, 'executionStoreDatabase'>): StoredRuns {
  const env = options.env ?? process.env;
  const places = runStateOf(env, options.home ?? homeOf(env));
  const stateFolder = executionStoreDatabase.preparedStateFolder(places.folder);
  const stores = new executionStoreDatabase.DatabaseExecutionStores({ url: places.storeUrl, redactor: options.redactor, clock: options.objects.clock });
  return { store: executionStoreOf(specFlow, stores), stores, storeUrl: places.storeUrl, claims: runClaims(options.objects, stateFolder), stateFolder };
}

function wiredProcess(options: WiringOptions, adapters: WiringAdapters, stored: () => StoredRuns = () => storedRuns(options, adapters)): ProcessWiring {
  const { agentAccounts, agentBrowser, codingAgent, keyAgent, progressLogFile, secretStore, settingsFiles, specFiles, terminalPanels, terminalView } = adapters;
  const env = options.env ?? process.env;
  const home = options.home ?? homeOf(env);
  const stale = options.stale;
  const { redactor } = options;
  const parts = options.parts ?? flowPartsOf(env, stale ? { stale, redactor } : { redactor }, adapters);
  const cwd = options.cwd ?? process.cwd();
  const outsideRoot = settingsFiles.toolRootRefusal(env, home);
  if (outsideRoot !== undefined) throw new Error(outsideRoot);
  const loaded = settingsFiles.loadConfiguration({ home, cwd, env });
  const { configuration } = loaded;
  const machine = settingsFiles.machinePlacesOf(configuration, home);
  const notesRefused = settingsFiles.missingNotesFolderRefusal(loaded, home) ?? settingsFiles.vaultNameRefusal(configuration, env, home);
  if (notesRefused !== undefined) throw new Error(notesRefused);
  const { store, stores, storeUrl, claims, stateFolder: state } = stored();
  const repository = repositoryPath(env);
  const secrets = rememberedSecrets(secretStore.lazySecretSource({ env, home, kind: () => configuration.secrets.source }), redactor);
  const exit = options.hangupExit;
  const terminal = options.terminal ?? terminalView.terminalLineChannel(redactor);
  const rows = new progressLogFile.ProgressRows();
  const print = shownProgress(terminal, rows, options.print, adapters);
  const viewShown = terminal instanceof terminalView.ViewChannel;
  const processes = new codingAgent.ActorProcesses();
  const policy = runLaunchPolicy({ configuration, env, home, repository }, adapters);
  const files = new specFiles.DiskRepositoryFiles();
  const printers = options.printers ?? new RunPrinters();
  const claudePath = machine.claudeProgram;
  const accounts = agentAccounts.claudeAccounts(configuration.accounts, { home, defaultHome: policy.claudeHome });
  const mastraAgent = {
    stateFolder: state,
    browserProfile: agentBrowser.browserProfilesRoot(state),
    dockerHost: configuration.docker.host,
    ...(configuration.secrets.checkModelInput ? { checkModelInput: true } : {}),
  };
  return {
    configuration,
    printers,
    store,
    stores,
    storeUrl,
    claims,
    secretNames: secretStore.secretNames(configuration),
    stateFolder: state,
    terminal,
    processes,
    launchLog: new codingAgent.LaunchLog(join(state, 'launch.log'), redactor),
    env: { ...env },
    claudePath,
    actorServer: parts.actorServer,
    permissionMinutes: configuration.limits.permissionMinutes,
    stallMinutes: configuration.limits.stallMinutes,
    taskMinutes: configuration.limits.taskMinutes,
    notesBackend: configuration.notes.backend,
    notesFolder: notesPlace({ configuration, env, home, repository }, adapters),
    vaultName: env.SPEC_VAULT || configuration.notes.vault,
    languages: configuration.language,
    permissions: configuration.permissions,
    progress: (specId) => {
      const printer = printers.kept(specId, new progressLogFile.ProgressPrinter({ logPath: progressLogFile.progressLogPath(state, specId), print: (line) => print(line, specId), redactor }));
      return viewShown ? unheld(printer) : printer;
    },
    rows,
    contextLimit: contextLimitPlace(configuration, state, adapters),
    meter: options.meter,
    waitFor: configuration.auto.waitFor,
    checkModelInput: configuration.secrets.checkModelInput,
    accounts,
    mastraAgent,
    hosts: (warn) => terminalPanels.terminalHosts(env, { warn, renames: viewShown }),
    sshAgents: new keyAgent.ActorSshAgents({ stateFolder: state }),
    specParts: (specId) => ({ terminal, processes, sshAgents: new keyAgent.ActorSshAgents({ stateFolder: state, specId }) }),
    sshKey: (name) => secrets.sshKey(name),
    policy,
    redactor,
    loadKeyedParts: () => specFlowKeyedParts(redactor),
    desk: (control, operations) =>
      configuration.desk.on
        ? deskParts({ specId: control.specId, operations, configuration, policy, env, cwd, claudePath, stateFolder: state, accounts, mastraAgent, printers, machine: control.machine, redactor, adapters })
        : undefined,
    today: systemTextClock.today,
    record: (specId) => parts.record(specId),
    runners: turnRunners(adapters),
    worktrees: (facts, history) => new HistorySliceWorktrees({ history, files }, facts.repo, facts.branch),
    specText: (facts) => readFile(facts.specPath, 'utf8'),
    adapters,
    onOpen: (run: LocalOpenedRun) => {
      const detachHangup = exit ? installHangup(runHangup(run.control, exit, options.hangupDecided)) : undefined;
      const detachStale = stale?.route((line) => run.control.notice(line));
      return {
        detach: () => {
          detachHangup?.();
          detachStale?.();
        },
      };
    },
  };
}

export async function processWiring(options: WiringOptions): Promise<ProcessWiring> {
  return wiredProcess(options, options.adapters ?? (await wiringAdapters()));
}

export type HangupPlace = { mastra(): HostedMastra | undefined; collector(): CollectorExporter | undefined; exit(code: number): void };

export type HangupWiring = { wiring(): ProcessWiring; stored(): StoredRuns; hangingUp(): boolean; closeTerminal(): void };

export async function processHangupWiring(options: Omit<WiringOptions, 'hangupExit' | 'hangupDecided'>, place: HangupPlace): Promise<HangupWiring> {
  const adapters = options.adapters ?? (await wiringAdapters());
  let wired: ProcessWiring | undefined;
  let kept: StoredRuns | undefined;
  const stored = () => (kept ??= storedRuns(options, adapters));
  let hangingUp = false;
  let exitAfterTelemetry: Promise<HangupExit> | undefined;
  const hangupDecided: HangupDecided = (outcome) => {
    hangingUp = true;
    place.collector()?.hungUp(outcome);
  };
  const hangupExit: HangupExit = (code) => {
    wired?.terminal.close();
    exitAfterTelemetry ??= import('#bridges/workflow-host').then(({ exitAfterShutdown }) => exitAfterShutdown(() => place.mastra(), (exitCode) => place.exit(exitCode)));
    exitAfterTelemetry.then((exit) => exit(code)).catch(() => place.exit(code));
  };
  return {
    wiring: () => (wired ??= wiredProcess({ ...options, hangupExit, hangupDecided }, adapters, stored)),
    stored,
    hangingUp: () => hangingUp,
    closeTerminal: () => wired?.terminal.close(),
  };
}
