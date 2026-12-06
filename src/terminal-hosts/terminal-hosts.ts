import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import type { Environment } from '../flow-contracts/actor-environment.ts';

export type StepPlace = { specId: string; actor: string; slice?: string; step: string };

export type TerminalHosts = {
  runOpened(specId: string): Promise<void>;
  stepStarted(place: StepPlace): Promise<void>;
  agentStarted?(place: StepPlace): Promise<void>;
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
export const SPEC_RUN_LAUNCHER = resolve(import.meta.dirname, '..', '..', 'bin', 'spec-run');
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
  return ['split', ...rexSession(env), ...anchor, '--split=right', '--label', sideBlockLabel(specId), '--focus=false', '--', ...watchCommand, 'watch', specId];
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

export function herdrPanel(place: StepPlace, watchCommand: string[]): string[] {
  const labels = ['--label', `spec=${place.specId}`, '--label', `actor=${panelName(place)}`];
  return ['run', '--bg', '--rm', '--no-notify', ...labels, '--', ...panelWatch(place, watchCommand)];
}

export function terminalHosts(env: Environment, options: TerminalHostsOptions = {}): TerminalHosts {
  const opened = new Set<string>();
  const limits = { callMs: options.callMs ?? HOST_CALL_MS, graceMs: options.graceMs ?? HOST_GRACE_MS };
  let labelled = '';
  const call = async (command: string, args: string[]) => {
    const { failure } = await callHost(command, args, env, limits);
    if (failure !== undefined) options.warn?.(`${command} not reached: ${failure}`);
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
      await call(HERDR, labels);
    },
    async agentStarted(place) {
      const watch = options.watchCommand ?? WATCH_COMMAND;
      if (insideRex(env)) await call(REX, rexPanel(env, place, watch));
      if (env.HC_TERMINAL_ID) await call(HERDR, herdrPanel(place, watch));
    },
  };
}
