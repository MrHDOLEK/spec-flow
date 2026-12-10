import { spawn } from 'node:child_process';
import type { Environment } from '#lib/child-environment';
import { installPath } from '#lib/install-root';
import { isSpecId, TITLE_SEPARATOR } from '#processes/spec-flow/values';

export type StepPlace = { specId: string; actor: string; slice?: string; step: string; label?: string };

export type TerminalHosts = {
  runOpened(specId: string): Promise<void>;
  stepStarted(place: StepPlace): Promise<void>;
  agentStarted?(place: StepPlace): Promise<boolean>;
  runNamed?(text: string): Promise<void>;
  runClosed?(): Promise<void>;
};

export type TerminalHostsOptions = {
  warn?: (line: string) => void;
  watchCommand?: string[];
  callMs?: number;
  graceMs?: number;
  renames?: boolean;
  closeMs?: number;
  closeGraceMs?: number;
};

export const HOST_CALL_MS = 10_000;
export const HOST_GRACE_MS = 2_000;
export const HOST_CLOSE_MS = 3_000;
export const HOST_CLOSE_GRACE_MS = 1_000;
export const REX = 'rex';
export const HERDR = 'hc';
const HERDR_APP = 'herdr-app';
const REX_NO_AUTOSTART = '--autostart=false';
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

function rexSessionValue(env: Environment): string | undefined {
  return env.REX_BLOCK || env.REX_SESSION || undefined;
}

function rexSession(env: Environment): string[] {
  const session = rexSessionValue(env);
  return session ? ['-s', session] : [];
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
  const title = place.label === undefined ? [] : ['--title', place.label];
  return [...watchCommand, 'watch', place.specId, '--actor', panelName(place), ...title, '--until-end'];
}

export function rexPanel(env: Environment, place: StepPlace, watchCommand: string[]): string[] {
  const label = sideBlockLabel(place.specId);
  return ['split', ...rexSession(env), '-b', label, '--split=below', '--label', `${label}-${panelName(place)}`, '--focus=false', '--', ...panelWatch(place, watchCommand)];
}

type HerdrTab = { space: string; tab: string };

type HerdrPlace = HerdrTab & { pane?: string };

type HerdrListing = { spaces?: { id?: unknown; tabs?: { id?: unknown; terminals?: { terminal?: unknown; pane?: unknown }[] }[] }[] };

function herdrPlaceOf(listing: string, terminal: string): HerdrPlace | undefined {
  try {
    const { spaces } = JSON.parse(listing) as HerdrListing;
    for (const space of spaces ?? []) {
      for (const tab of space.tabs ?? []) {
        const held = (tab.terminals ?? []).find((candidate) => candidate.terminal === terminal);
        if (!held || typeof space.id !== 'string' || typeof tab.id !== 'string') continue;
        return { space: space.id, tab: tab.id, ...(typeof held.pane === 'string' ? { pane: held.pane } : {}) };
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function paneRename(pane: string, name: string): string[] {
  return ['do', 'pane.rename', JSON.stringify({ pane, name })];
}

function sessionLabelOf(inspected: string): string | undefined {
  try {
    const shown = JSON.parse(inspected) as { label?: unknown; session?: { label?: unknown } };
    const label = shown.label ?? shown.session?.label;
    return typeof label === 'string' ? label : undefined;
  } catch {
    return undefined;
  }
}

function isRunTitle(label: string): boolean {
  return isSpecId(label.split(TITLE_SEPARATOR)[0]);
}

function settledWithin(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    const stop = () => {
      clearTimeout(timer);
      done();
    };
    work.then(stop, stop);
  });
}

type HostCall = (command: string, args: string[], warning: (line: string) => void, limits: CallLimits, stdout?: 'ignore' | 'pipe') => Promise<HostAnswer>;

type RunNameParts = {
  ask: HostCall;
  herdrPlace: () => Promise<HerdrPlace | undefined> | undefined;
  warnHerdr: (line: string) => void;
  warn: (line: string) => void;
  limits: CallLimits;
  closeLimits: CallLimits;
};

function runNameHosts(env: Environment, parts: RunNameParts): Required<Pick<TerminalHosts, 'runNamed' | 'runClosed'>> {
  const { ask, warnHerdr, limits, closeLimits } = parts;
  const session = insideRex(env) ? rexSessionValue(env) : undefined;
  let renamedPane: string | undefined;
  let rexKept: Promise<string | undefined> | undefined;
  let rexLastSet: string | undefined;
  let naming: Promise<unknown> = Promise.resolve();
  let closing: Promise<void> | undefined;
  let rexWarned = false;
  const warnRex = (line: string) => {
    if (rexWarned) return;
    rexWarned = true;
    parts.warn(line);
  };
  const readRexLabel = async (place: string, callLimits: CallLimits) => {
    const answer = await ask(REX, ['session', 'inspect', place, '--json'], warnRex, callLimits, 'pipe');
    if (answer.failure !== undefined) return undefined;
    const label = sessionLabelOf(answer.output);
    if (label === undefined) warnRex(`${REX} session inspect shows no label`);
    return label;
  };
  const nameHerdr = async (text: string) => {
    const pane = (await parts.herdrPlace())?.pane;
    if (pane === undefined || closing) return;
    renamedPane = pane;
    await ask(HERDR_APP, paneRename(pane, text), warnHerdr, limits);
  };
  const nameRex = async (text: string) => {
    if (session === undefined) return;
    rexKept ??= readRexLabel(session, limits).then((label) => (label !== undefined && isRunTitle(label) ? '' : label));
    if ((await rexKept) === undefined || closing) return;
    rexLastSet = text;
    await ask(REX, ['session', 'rename', session, '--', text], warnRex, limits);
  };
  const unnameHerdr = async () => {
    if (renamedPane !== undefined) await ask(HERDR_APP, paneRename(renamedPane, ''), warnHerdr, closeLimits);
  };
  const putBackRex = async () => {
    if (session === undefined || rexLastSet === undefined) return;
    const kept = await rexKept;
    if (kept === undefined) return;
    const label = await readRexLabel(session, closeLimits);
    if (label === rexLastSet) await ask(REX, ['session', 'rename', session, '--', kept], warnRex, closeLimits);
  };
  const closeNames = async () => {
    await settledWithin(naming, closeLimits.callMs + closeLimits.graceMs);
    await Promise.all([unnameHerdr(), putBackRex()]);
  };
  return {
    async runNamed(text) {
      if (closing) return;
      naming = naming.then(() => Promise.all([nameHerdr(text), nameRex(text)]));
      await naming;
    },
    runClosed() {
      closing ??= closeNames();
      return closing;
    },
  };
}

export function herdrPanel(place: StepPlace, watchCommand: string[], tab?: HerdrTab): string[] {
  const labels = ['--label', `spec=${place.specId}`, '--label', `actor=${panelName(place)}`];
  const placement = tab ? ['--label', `herdr.space=${tab.space}`, '--label', `herdr.tab=${tab.tab}`] : [];
  return ['run', '--bg', '--rm', '--no-notify', ...labels, ...placement, '--', ...panelWatch(place, watchCommand)];
}

export function terminalHosts(env: Environment, options: TerminalHostsOptions = {}): TerminalHosts {
  const opened = new Set<string>();
  const limits = { callMs: options.callMs ?? HOST_CALL_MS, graceMs: options.graceMs ?? HOST_GRACE_MS };
  const closeLimits = { callMs: options.closeMs ?? HOST_CLOSE_MS, graceMs: options.closeGraceMs ?? HOST_CLOSE_GRACE_MS };
  let labelled = '';
  let herdrWarned = false;
  let runPlace: Promise<HerdrPlace | undefined> | undefined;
  const warn = (line: string) => options.warn?.(line);
  const warnHerdr = (line: string) => {
    if (herdrWarned) return;
    herdrWarned = true;
    warn(line);
  };
  const ask: HostCall = async (command, args, warning, callLimits, stdout = 'ignore') => {
    const answer = await callHost(command, command === REX ? [REX_NO_AUTOSTART, ...args] : args, env, callLimits, stdout);
    if (answer.failure !== undefined) warning(`${command} not reached: ${answer.failure}`);
    return answer;
  };
  const call = async (command: string, args: string[], warning = warn): Promise<boolean> => {
    const { failure } = await ask(command, args, warning, limits);
    return failure === undefined;
  };
  const findRunPlace = async (terminal: string) => {
    const listing = await callHost(HERDR_APP, ['ls'], env, limits, 'pipe');
    if (listing.failure !== undefined) {
      warnHerdr(`${HERDR_APP} not reached: ${listing.failure}`);
      return undefined;
    }
    const place = herdrPlaceOf(listing.output, terminal);
    if (!place) warnHerdr(`${HERDR_APP} lists no tab with terminal ${terminal}`);
    return place;
  };
  const herdrPlace = () => {
    const terminal = env.HC_TERMINAL_ID;
    if (!terminal) return undefined;
    runPlace ??= findRunPlace(terminal);
    return runPlace;
  };
  const names = options.renames ? runNameHosts(env, { ask, herdrPlace, warnHerdr, warn, limits, closeLimits }) : {};
  const closeSideBlocks = async (specId: string) => {
    const listing = await callHost(REX, [REX_NO_AUTOSTART, 'block', 'ls', ...rexSession(env), '--json'], env, limits, 'pipe');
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
      const tab = herdrPlace();
      if (!tab) return inRex;
      const inHerdr = await call(HERDR, herdrPanel(place, watch, await tab), warnHerdr);
      return inRex || inHerdr;
    },
    ...names,
  };
}
