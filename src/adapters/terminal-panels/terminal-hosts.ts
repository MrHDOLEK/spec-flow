import { spawn } from 'node:child_process';
import type { Environment } from '#lib/child-environment';
import { installPath } from '#lib/install-root';

export type StepPlace = { specId: string; actor: string; slice?: string; step: string };

export type TerminalHosts = {
  runOpened(specId: string): Promise<void>;
  stepStarted(place: StepPlace): Promise<void>;
  agentStarted?(place: StepPlace): Promise<boolean>;
};

export type TerminalHostsOptions = {
  warn?: (line: string) => void;
  watchCommand?: string[];
  callMs?: number;
  graceMs?: number;
};

export const HOST_CALL_MS = 10_000;
export const HOST_GRACE_MS = 2_000;
export const REX = 'rex';
export const HERDR = 'hc';
const HERDR_APP = 'herdr-app';
export const SPEC_RUN_LAUNCHER = installPath('bin', 'spec-run');
export const WATCH_COMMAND = [SPEC_RUN_LAUNCHER];

const HOST_NAMES = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|TERM|TERM_PROGRAM|LC_[A-Z_]+|REX_[A-Z_]+|HC_[A-Z_]+)$/;

type CallLimits = { callMs: number; graceMs: number };

export function hostEnvironment(env: Environment): Environment {
  return Object.fromEntries(Object.entries(env).filter(([name, value]) => value !== undefined && HOST_NAMES.test(name)));
}

type HostAnswer = { failure?: string; output: string };

function callHost(command: string, args: string[], env: Environment, limits: CallLimits, stdout: 'ignore' | 'pipe' = 'ignore'): Promise<HostAnswer> {
  return new Promise((done) => {
    const child = spawn(command, args, { env: hostEnvironment(env) as NodeJS.ProcessEnv, stdio: ['ignore', stdout, 'ignore'] });
    let output = '';
    child.stdout?.on('data', (chunk) => {
      output += String(chunk);
    });
    let killTimer: NodeJS.Timeout | undefined;
    const termTimer = setTimeout(() => {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), limits.graceMs);
    }, limits.callMs);
    const finish = (failure: string | undefined) => {
      clearTimeout(termTimer);
      if (killTimer) clearTimeout(killTimer);
      done({ failure, output });
    };
    child.once('error', (error) => finish(error.message));
    child.once(stdout === 'pipe' ? 'close' : 'exit', (code: number | null, signal: NodeJS.Signals | null) => finish(code === 0 ? undefined : `exit ${code ?? signal}`));
  });
}

function insideRex(env: Environment): boolean {
  return env.TERM_PROGRAM === 'rex' || Boolean(env.REX_BLOCK);
}

function rexSession(env: Environment): string[] {
  return env.REX_SESSION ? ['-s', env.REX_SESSION] : [];
}

function sideBlockLabel(specId: string): string {
  return `spec-run-${specId}`;
}

export function rexSideBlock(env: Environment, specId: string, watchCommand: string[]): string[] {
  const anchor = env.REX_BLOCK ? ['-b', env.REX_BLOCK] : [];
  return ['split', ...rexSession(env), ...anchor, '--split=right', '--label', sideBlockLabel(specId), '--focus=false', '--', ...watchCommand, 'watch', specId, '--until-end'];
}

const PANEL_NAME = /^(?:[a-z]+|S[0-9]+)$/;

function ofSideBlock(label: unknown, sideLabel: string): boolean {
  if (typeof label !== 'string') return false;
  if (label === sideLabel) return true;
  return label.startsWith(`${sideLabel}-`) && PANEL_NAME.test(label.slice(sideLabel.length + 1));
}

function runBlocks(listing: string, sideLabel: string): string[] {
  try {
    const { blocks } = JSON.parse(listing) as { blocks?: { block_id?: unknown; label?: unknown }[] };
    return (blocks ?? []).flatMap((block) => (ofSideBlock(block.label, sideLabel) && typeof block.block_id === 'string' ? [block.block_id] : []));
  } catch {
    return [];
  }
}

export function herdrLabels(terminal: string, place: StepPlace): string[] {
  return ['label', terminal, `spec=${place.specId}`, `actor=${place.actor}`, `step=${place.step}`];
}

function panelName(place: StepPlace): string {
  return place.slice ?? place.actor;
}

function panelWatch(place: StepPlace, watchCommand: string[]): string[] {
  return [...watchCommand, 'watch', place.specId, '--actor', panelName(place), '--until-end'];
}

export function rexPanel(env: Environment, place: StepPlace, watchCommand: string[]): string[] {
  const label = sideBlockLabel(place.specId);
  return ['split', ...rexSession(env), '-b', label, '--split=below', '--label', `${label}-${panelName(place)}`, '--focus=false', '--', ...panelWatch(place, watchCommand)];
}

type HerdrTab = { space: string; tab: string };

type HerdrListing = { spaces?: { id?: unknown; tabs?: { id?: unknown; terminals?: { terminal?: unknown }[] }[] }[] };

function herdrTabOf(listing: string, terminal: string): HerdrTab | undefined {
  try {
    const { spaces } = JSON.parse(listing) as HerdrListing;
    for (const space of spaces ?? []) {
      const tab = (space.tabs ?? []).find((candidate) => (candidate.terminals ?? []).some((held) => held.terminal === terminal));
      if (tab && typeof space.id === 'string' && typeof tab.id === 'string') return { space: space.id, tab: tab.id };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function herdrPanel(place: StepPlace, watchCommand: string[], tab?: HerdrTab): string[] {
  const labels = ['--label', `spec=${place.specId}`, '--label', `actor=${panelName(place)}`];
  const placement = tab ? ['--label', `herdr.space=${tab.space}`, '--label', `herdr.tab=${tab.tab}`] : [];
  return ['run', '--bg', '--rm', '--no-notify', ...labels, ...placement, '--', ...panelWatch(place, watchCommand)];
}

export function terminalHosts(env: Environment, options: TerminalHostsOptions = {}): TerminalHosts {
  const opened = new Set<string>();
  const limits = { callMs: options.callMs ?? HOST_CALL_MS, graceMs: options.graceMs ?? HOST_GRACE_MS };
  let labelled = '';
  let herdrWarned = false;
  let runTab: Promise<HerdrTab | undefined> | undefined;
  const warn = (line: string) => options.warn?.(line);
  const warnHerdr = (line: string) => {
    if (herdrWarned) return;
    herdrWarned = true;
    warn(line);
  };
  const call = async (command: string, args: string[], warning = warn): Promise<boolean> => {
    const { failure } = await callHost(command, args, env, limits);
    if (failure !== undefined) warning(`${command} not reached: ${failure}`);
    return failure === undefined;
  };
  const findRunTab = async (terminal: string) => {
    const listing = await callHost(HERDR_APP, ['ls'], env, limits, 'pipe');
    if (listing.failure !== undefined) {
      warnHerdr(`${HERDR_APP} not reached: ${listing.failure}`);
      return undefined;
    }
    const tab = herdrTabOf(listing.output, terminal);
    if (!tab) warnHerdr(`${HERDR_APP} lists no tab with terminal ${terminal}`);
    return tab;
  };
  const closeSideBlocks = async (specId: string) => {
    const listing = await callHost(REX, ['block', 'ls', ...rexSession(env), '--json'], env, limits, 'pipe');
    const found = listing.failure === undefined ? runBlocks(listing.output, sideBlockLabel(specId)) : [];
    const stale = found.filter((block) => block !== env.REX_BLOCK);
    if (stale.length > 0) await call(REX, ['block', 'close', ...rexSession(env), ...stale]);
  };
  return {
    async runOpened(specId) {
      if (!insideRex(env) || opened.has(specId)) return;
      opened.add(specId);
      await closeSideBlocks(specId);
      await call(REX, rexSideBlock(env, specId, options.watchCommand ?? WATCH_COMMAND));
    },
    async stepStarted(place) {
      const terminal = env.HC_TERMINAL_ID;
      if (!terminal) return;
      const labels = herdrLabels(terminal, place);
      if (labels.join(' ') === labelled) return;
      labelled = labels.join(' ');
      await call(HERDR, labels, warnHerdr);
    },
    async agentStarted(place) {
      const watch = options.watchCommand ?? WATCH_COMMAND;
      const inRex = insideRex(env) && (await call(REX, rexPanel(env, place, watch)));
      const terminal = env.HC_TERMINAL_ID;
      if (!terminal) return inRex;
      runTab ??= findRunTab(terminal);
      const inHerdr = await call(HERDR, herdrPanel(place, watch, await runTab), warnHerdr);
      return inRex || inHerdr;
    },
  };
}
