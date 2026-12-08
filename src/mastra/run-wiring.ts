import { readFile } from 'node:fs/promises';
import type { Mastra } from '@mastra/core';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { launchActor } from '../actor-launch/runner-choice.ts';
import { ActorSshAgents } from '../adapters/key-agent/index.ts';
import { type FlowParts, installHangup, processVaultCommands, specFlowKeyedParts, vaultFlowParts } from '../command-line/start-up/index.ts';
import { installedCliPath } from '../adapters/coding-agent/index.ts';
import { ActorProcesses } from '../adapters/coding-agent/index.ts';
import { LaunchLog } from '../adapters/coding-agent/index.ts';
import { terminalLineChannel, ViewChannel } from '../bridges/terminal-view/index.ts';
import type { OwnerTerminal } from '../owner-prompts/prompt-queue.ts';
import { loadConfiguration, type RunConfiguration } from '../adapters/settings-files/index.ts';
import { ProgressPrinter } from '../run-progress/progress-printer.ts';
import { progressLogPath } from '../run-progress/progress-log.ts';
import type { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { lazySecretSource, type SecretSource, secretNames, vaultKeyReader } from '../adapters/secret-store/index.ts';
import { terminalHosts } from '../adapters/terminal-panels/index.ts';
import { notesPlace, runLaunchPolicy } from './run-launch-policy.ts';
import { prepareStateFolder, storeUrl } from './store-path.ts';
import { GitSliceWorktrees } from './workflows/developer-slices.ts';
import { LibsqlRunStore } from './workflows/run-store.ts';
import type { OpenedRun, RunWiring } from './workflows/run-session.ts';
import { type HangupDecided, type HangupExit, hangupHandler } from '../core/process-engine/runtime/index.ts';
import { systemTextClock } from '../lib/clock/index.ts';
import type { ProgressSink, RunMeterSink } from '../core/process-engine/io/index.ts';
import { ProgressRows, showProgress } from '../run-view/progress-rows.ts';
import { terminalView } from '../run-view/terminal-view.ts';
import { accountWindows, contextWindowsPath, FileModelWindows } from '../context-meter/model-windows.ts';
import { claudeAccounts } from '../adapters/agent-accounts/index.ts';
import { browserProfilesRoot } from '../adapters/agent-browser/index.ts';
import type { ContextLimitPlace } from '../actor-launch/launch-context-limit.ts';
import type { CollectorExporter } from '../bridges/trace-export/index.ts';
import { INSTALL_ROOT } from '../lib/install-root/index.ts';

export type { BoardAction, NewSpecOptions } from '../processes/spec-flow/api/index.ts';
export type { FlowParts } from '../command-line/start-up/index.ts';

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

export function processFlowParts(env: NodeJS.ProcessEnv, place: FlowPartsPlace): FlowParts {
  const cwd = place.cwd ?? process.cwd();
  const stale = place.stale;
  const configuration = () => loadConfiguration({ home: env.HOME || homedir(), cwd, env }).configuration;
  const commands = processVaultCommands({
    env,
    cwd,
    key: vaultKeyReader(rememberedSecrets(lazySecretSource({ env, kind: () => configuration().secrets.source }), place.redactor)),
    configuration,
    pluginUrl: place.pluginUrl,
    stale: stale ? (line) => stale.write(line) : undefined,
  });
  return vaultFlowParts({ commands, cwd, env });
}

export function repositoryPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPEC_RUN_REPOSITORY ?? INSTALL_ROOT;
}

export function claudePath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPEC_RUN_CLAUDE_PATH ?? installedCliPath(env.HOME);
}

export type WiringOptions = {
  parts?: FlowParts;
  redactor: SecretRedactor;
  meter?: RunMeterSink;
  terminal?: OwnerTerminal;
  home?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  print?: (line: string) => void;
  stale?: StaleLines;
  hangupExit?: HangupExit;
  hangupDecided?: HangupDecided;
};

export type ProcessWiring = RunWiring & { store: LibsqlRunStore; storeUrl: string; secretNames: string[]; configuration: RunConfiguration; terminal: OwnerTerminal };

function contextLimitPlace(configuration: RunConfiguration, stateFolder: string): ContextLimitPlace {
  const windows = new FileModelWindows(contextWindowsPath(stateFolder));
  return {
    limitTokens: configuration.context.limitTokens,
    windowTokens: configuration.context.windowTokens,
    graceCalls: configuration.context.handOffGraceCalls,
    windows: (account) => accountWindows(windows, account),
  };
}

export function runTerminal(redactor: SecretRedactor): OwnerTerminal {
  return process.stdin.isTTY && process.stdout.isTTY ? new ViewChannel({ view: terminalView({ promptLine: true, redactor }) }) : terminalLineChannel(redactor);
}

function shownProgress(terminal: OwnerTerminal, rows: ProgressRows, print: ((line: string) => void) | undefined): (line: string, specId: string) => void {
  if (!print && terminal instanceof ViewChannel) return showProgress(terminal, rows);
  const shown = print ?? ((line: string) => process.stdout.write(`${line}\n`));
  return (line, specId) => {
    rows.take(line, specId);
    shown(line);
  };
}

function unheld(printer: ProgressSink): ProgressSink {
  return { event: (event) => printer.event(event), hold: () => {}, release: () => {} };
}

export function processWiring(options: WiringOptions): ProcessWiring {
  const env = options.env ?? process.env;
  const home = options.home ?? (env.HOME || homedir());
  const stale = options.stale;
  const { redactor } = options;
  const parts = options.parts ?? processFlowParts(env, stale ? { stale, redactor } : { redactor });
  const cwd = options.cwd ?? process.cwd();
  const { configuration } = loadConfiguration({ home, cwd, env });
  const state = prepareStateFolder(home);
  const repository = repositoryPath(env);
  const secrets = rememberedSecrets(lazySecretSource({ env, home, kind: () => configuration.secrets.source }), redactor);
  const exit = options.hangupExit;
  const terminal = options.terminal ?? terminalLineChannel(redactor);
  const rows = new ProgressRows();
  const print = shownProgress(terminal, rows, options.print);
  const viewShown = terminal instanceof ViewChannel;
  const processes = new ActorProcesses();
  const policy = runLaunchPolicy({ configuration, env, home, repository });
  return {
    configuration,
    store: new LibsqlRunStore(storeUrl(home), redactor),
    storeUrl: storeUrl(home),
    secretNames: secretNames(configuration),
    stateFolder: state,
    terminal,
    processes,
    launchLog: new LaunchLog(join(state, 'launch.log'), redactor),
    env: { ...env },
    claudePath: claudePath(env),
    actorServer: parts.actorServer,
    permissionMinutes: configuration.limits.permissionMinutes,
    stallMinutes: configuration.limits.stallMinutes,
    taskMinutes: configuration.limits.taskMinutes,
    notesBackend: configuration.notes.backend,
    notesFolder: notesPlace({ configuration, env, home, repository }),
    vaultName: env.SPEC_VAULT || configuration.notes.vault,
    languages: configuration.language,
    permissions: configuration.permissions,
    progress: (specId) => {
      const printer = new ProgressPrinter({ logPath: progressLogPath(home, specId), print: (line) => print(line, specId), redactor });
      return viewShown ? unheld(printer) : printer;
    },
    rows,
    contextLimit: contextLimitPlace(configuration, state),
    meter: options.meter,
    waitFor: configuration.auto.waitFor,
    checkModelInput: configuration.secrets.checkModelInput,
    operators: configuration.engine.operators,
    accounts: claudeAccounts(configuration.accounts, { home, defaultHome: policy.claudeHome }),
    mastraAgent: {
      stateFolder: state,
      browserProfile: browserProfilesRoot(home),
      dockerHost: configuration.docker.host,
      ...(configuration.secrets.checkModelInput ? { checkModelInput: true } : {}),
    },
    hosts: (warn) => terminalHosts(env, { warn }),
    sshAgents: new ActorSshAgents({ stateFolder: state }),
    specParts: (specId) => ({ terminal, processes, sshAgents: new ActorSshAgents({ stateFolder: state, specId }) }),
    sshKey: (name) => secrets.sshKey(name),
    policy,
    redactor,
    loadKeyedParts: () => specFlowKeyedParts(redactor),
    today: systemTextClock.today,
    now: () => new Date(),
    record: (specId) => parts.record(specId),
    launch: launchActor,
    worktrees: (facts) => new GitSliceWorktrees(facts.repo, facts.branch),
    specText: (facts) => readFile(facts.specPath, 'utf8'),
    onOpen: (run: OpenedRun) => {
      const detachHangup = exit ? installHangup(hangupHandler(run.control.hangupSteps(exit, options.hangupDecided))) : undefined;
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

export type HangupPlace = { mastra(): Mastra | undefined; collector(): CollectorExporter | undefined; exit(code: number): void };

export type HangupWiring = { wiring(): ProcessWiring; hangingUp(): boolean; closeTerminal(): void };

export function processHangupWiring(options: Omit<WiringOptions, 'hangupExit' | 'hangupDecided'>, place: HangupPlace): HangupWiring {
  let wired: ProcessWiring | undefined;
  let hangingUp = false;
  let exitAfterTelemetry: Promise<HangupExit> | undefined;
  const hangupDecided: HangupDecided = (outcome) => {
    hangingUp = true;
    place.collector()?.hungUp(outcome);
  };
  const hangupExit: HangupExit = (code) => {
    wired?.terminal.close();
    exitAfterTelemetry ??= import('./spec-run-mastra.ts').then(({ exitAfterShutdown }) => exitAfterShutdown(() => place.mastra(), (exitCode) => place.exit(exitCode)));
    exitAfterTelemetry.then((exit) => exit(code)).catch(() => place.exit(code));
  };
  return {
    wiring: () => (wired ??= processWiring({ ...options, hangupExit, hangupDecided })),
    hangingUp: () => hangingUp,
    closeTerminal: () => wired?.terminal.close(),
  };
}
