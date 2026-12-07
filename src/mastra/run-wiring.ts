import { readFile } from 'node:fs/promises';
import type { Mastra } from '@mastra/core';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchActor } from '../actor-launch/actor-launch.ts';
import { ActorSshAgents } from '../actor-ssh-agent/actor-ssh-agent.ts';
import type { FlowParts } from '../flow-contracts/flow-parts.ts';
import { installedCliPath } from '../actor-launch/cli-version.ts';
import { ActorProcesses } from '../actor-launch/actor-processes.ts';
import { LaunchLog } from '../actor-launch/step-watch.ts';
import { processTerminal, ViewTerminal } from '../owner-prompts/owner-terminal.ts';
import type { OwnerTerminal } from '../owner-prompts/prompt-queue.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { ProgressPrinter } from '../run-progress/progress-printer.ts';
import { progressLogPath } from '../run-progress/progress-log.ts';
import type { SecretRedactor } from '../secret-redaction/secret-redaction.ts';
import { lazySecretSource } from '../secret-source/configured-secrets.ts';
import type { SecretSource } from '../secret-source/secret-source.ts';
import { secretNames } from '../secret-source/secret-names.ts';
import { vaultKeyReader } from '../secret-source/vault-key.ts';
import { terminalHosts } from '../terminal-hosts/terminal-hosts.ts';
import { notesPlace, runLaunchPolicy } from './run-launch-policy.ts';
import { prepareStateFolder, storeUrl } from './store-path.ts';
import { GitSliceWorktrees } from './workflows/developer-slices.ts';
import { LibsqlRunStore } from './workflows/run-store.ts';
import type { OpenedRun, RunWiring } from './workflows/run-session.ts';
import { type HangupDecided, type HangupExit, hangupHandler, installHangup } from '../owner-prompts/hangup.ts';
import { processVaultCommands, vaultFlowParts } from '../vault-flow/vault-flow-parts.ts';
import { systemClock } from '../flow-record/clock.ts';
import type { ProgressSink } from '../flow-contracts/progress-events.ts';
import type { RunMeterSink } from '../flow-contracts/context-meter.ts';
import { ProgressRows, showProgress } from '../run-view/progress-rows.ts';
import { terminalView } from '../run-view/terminal-view.ts';
import { accountWindows, contextWindowsPath, FileModelWindows } from '../context-meter/model-windows.ts';
import { claudeAccounts } from '../claude-accounts/claude-accounts.ts';
import { browserProfilesRoot } from '../actor-browser/browser-server.ts';
import type { RunConfiguration } from '../run-configuration/configuration-schema.ts';
import type { ContextLimitPlace } from '../actor-launch/launch-context-limit.ts';
import type { CollectorExporter } from '../run-telemetry/collector-export.ts';

export type { BoardAction, FlowParts, NewSpecOptions } from '../flow-contracts/flow-parts.ts';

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
  const commands = processVaultCommands({
    env,
    cwd,
    key: vaultKeyReader(rememberedSecrets(lazySecretSource({ env, cwd }), place.redactor)),
    pluginUrl: place.pluginUrl,
    stale: stale ? (line) => stale.write(line) : undefined,
  });
  return vaultFlowParts({ commands, cwd, env });
}

export function repositoryPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.SPEC_RUN_REPOSITORY ?? resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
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
  return process.stdin.isTTY && process.stdout.isTTY ? new ViewTerminal({ view: terminalView({ promptLine: true, redactor }) }) : processTerminal(redactor);
}

function shownProgress(terminal: OwnerTerminal, rows: ProgressRows, print: ((line: string) => void) | undefined): (line: string, specId: string) => void {
  if (!print && terminal instanceof ViewTerminal) return showProgress(terminal, rows);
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
  const secrets = rememberedSecrets(lazySecretSource({ env, home, cwd }), redactor);
  const exit = options.hangupExit;
  const terminal = options.terminal ?? processTerminal(redactor);
  const rows = new ProgressRows();
  const print = shownProgress(terminal, rows, options.print);
  const viewShown = terminal instanceof ViewTerminal;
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
    today: systemClock.today,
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
