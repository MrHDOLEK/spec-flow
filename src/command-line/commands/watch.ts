import { parsedArguments } from '#lib/command-help';
import type { ExecutionViewFactory } from '#engine/api';
import { paneTitle, type RunSnapshot, runTitle } from '#processes/spec-flow/api';
import { FOLLOWED_RUN_TEXTS, fullExecutionView, homeOf, lineExecutionView, noColorOf, progressLogFile, runStateOf, VIEW_STAGE } from '../start-up/index.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

export const WATCH_LINES = 20;
export const WATCH_POLL_MS = 250;
export const RUN_CHECK_MS = 2000;
const READS_WITH_NO_ROW = 3;
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const NO_PROMPTS = { answer: () => {}, idleLine: () => {} };
const LOGGED_KIND = 'log: ';

type WatchView = (specId: string) => Promise<ExecutionViewFactory>;

const spec: CliCommandSpec = {
  name: 'watch',
  group: 'Inspect',
  headline: 'Follow the progress log of a spec.',
  description: `Prints the last ${WATCH_LINES} lines of the progress log of a spec, then each new line, until you stop it with Ctrl-C.`,
  arguments: [{ name: 'ID', description: 'The spec ID, such as AG-9.', required: true }],
  options: [
    { name: 'actor', type: 'string', value: 'name', description: 'Show the lines of this actor or slice only.' },
    {
      name: 'until-end',
      type: 'boolean',
      description: `Stop when the run stops, or when ${READS_WITH_NO_ROW} checks in a row find no run. With --actor, also stop when the row of that actor ends.`,
    },
    { name: 'title', type: 'string', value: 'role', description: 'Set the terminal title to this role, the spec ID and the run name.' },
  ],
  examples: [
    { command: 'spec-run watch AG-9', description: 'Follow every line of the run of AG-9.' },
    { command: 'spec-run watch AG-9 --until-end', description: 'Follow every line of the run of AG-9 until the run stops.' },
    { command: 'spec-run watch AG-9 --actor developer --until-end', description: 'Follow the developer until its row ends.' },
  ],
};

type RowCheck = (latest: RunSnapshot | undefined) => void;

async function latestRow(deps: CliDeps, specId: string): Promise<RunSnapshot | undefined> {
  try {
    return await deps.store().latest(specId);
  } catch {
    return undefined;
  }
}

function checkRow(deps: CliDeps, specId: string, checks: readonly RowCheck[], checkMs: number, watching: AbortSignal): NodeJS.Timeout {
  let reading = false;
  return setInterval(() => {
    if (reading) return;
    reading = true;
    void latestRow(deps, specId).then((latest) => {
      reading = false;
      if (watching.aborted) return;
      for (const check of checks) check(latest);
    });
  }, checkMs);
}

type RunState = 'running' | 'stopped' | 'no row';

function runState(deps: CliDeps, latest: RunSnapshot | undefined): RunState {
  if (latest === undefined) return 'no row';
  try {
    return deps.claims().opening.statusOf(latest) === 'running' ? 'running' : 'stopped';
  } catch {
    return 'no row';
  }
}

function endWhenRunStops(deps: CliDeps, ended: AbortController): RowCheck {
  let readsWithNoRow = 0;
  return (latest) => {
    if (ended.signal.aborted) return;
    const state = runState(deps, latest);
    readsWithNoRow = state === 'no row' ? readsWithNoRow + 1 : 0;
    if (state === 'stopped' || readsWithNoRow >= READS_WITH_NO_ROW) ended.abort();
  };
}

export async function watchProgress(
  deps: CliDeps,
  args: string[],
  signal: AbortSignal,
  pollMs: number,
  view?: WatchView,
  runCheckMs = pollMs,
): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const id = formedId(oneId(parsed.positionals, 'watch'), 'watch');
  const actor = parsed.text('actor');
  const role = parsed.text('title');
  const untilEnd = parsed.flag('until-end') === true;
  const { followProgress, lineOrigin, ProgressRows, progressLogPath } = await progressLogFile();
  const ended = new AbortController();
  const watching = AbortSignal.any([signal, ended.signal]);
  const shown = (await (view ?? (() => lineExecutionView(deps.print)))(id))(NO_PROMPTS);
  const rows = new ProgressRows();
  let open = true;
  const routed = (line: string) => {
    const origin = lineOrigin(line);
    return origin?.agentKey === VIEW_STAGE && origin.what.startsWith(LOGGED_KIND);
  };
  const take = (line: string, print: boolean) => {
    if (routed(line)) return;
    for (const event of rows.take(line, id)) {
      if (event.kind === 'row') open = true;
      if (event.kind === 'row-ended') open = false;
      if (print || event.kind !== 'line') shown.show(event);
    }
    if (untilEnd && actor !== undefined && !open) queueMicrotask(() => !open && ended.abort());
  };
  const titleOf = (runName: string | undefined) => (role === undefined ? runTitle(id, runName) : paneTitle(role, id, runName));
  let shownName = (await latestRow(deps, id))?.runName;
  shown.show({ kind: 'title', text: titleOf(shownName) });
  const followTitle: RowCheck = (latest) => {
    if (latest === undefined || latest.runName === shownName) return;
    shownName = latest.runName;
    shown.show({ kind: 'title', text: titleOf(shownName) });
  };
  const runCheck = checkRow(deps, id, untilEnd ? [followTitle, endWhenRunStops(deps, ended)] : [followTitle], runCheckMs, watching);
  try {
    await followProgress({
      path: progressLogPath(runStateOf(deps.env, homeOf(deps.env)).folder, id),
      print: (line) => take(line, true),
      earlier: (line) => take(line, false),
      ...(actor === undefined ? {} : { keep: (line: string) => lineOrigin(line)?.agentKey === actor }),
      signal: watching,
      lines: WATCH_LINES,
      pollMs,
    });
  } finally {
    clearInterval(runCheck);
    shown.close();
  }
  return EXIT.done;
}

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const stop = new AbortController();
    const listener = () => stop.abort();
    for (const signal of STOP_SIGNALS) process.once(signal, listener);
    const route = deps.route;
    const stateFolder = runStateOf(deps.env, homeOf(deps.env)).folder;
    const view: WatchView = (specId) =>
      process.stdout.isTTY ? fullExecutionView({ promptLine: false, redactor: new SecretRedactor(), ...FOLLOWED_RUN_TEXTS, noColor: noColorOf(deps.env), route: route && { route, stateFolder, specId } }) : lineExecutionView(deps.print);
    try {
      return await watchProgress(deps, args, stop.signal, WATCH_POLL_MS, view, RUN_CHECK_MS);
    } finally {
      for (const signal of STOP_SIGNALS) process.off(signal, listener);
    }
  },
};
