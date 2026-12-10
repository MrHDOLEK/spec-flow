import { parsedArguments } from '#lib/command-help';
import type { ExecutionViewFactory } from '#engine/api';
import { fullExecutionView, homeOf, lineExecutionView, noColorOf, progressLogFile, VIEW_STAGE } from '../start-up/index.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { SHOWN_KINDS } from '#processes/spec-flow/api';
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
  ],
  examples: [
    { command: 'spec-run watch AG-9', description: 'Follow every line of the run of AG-9.' },
    { command: 'spec-run watch AG-9 --until-end', description: 'Follow every line of the run of AG-9 until the run stops.' },
    { command: 'spec-run watch AG-9 --actor developer --until-end', description: 'Follow the developer until its row ends.' },
  ],
};

type RunState = 'running' | 'stopped' | 'no row';

async function runState(deps: CliDeps, specId: string): Promise<RunState> {
  try {
    const latest = await deps.store().latest(specId);
    if (latest === undefined) return 'no row';
    return deps.claims().opening.statusOf(latest) === 'running' ? 'running' : 'stopped';
  } catch {
    return 'no row';
  }
}

function endWhenRunStops(deps: CliDeps, specId: string, ended: AbortController, checkMs: number): NodeJS.Timeout {
  let readsWithNoRow = 0;
  return setInterval(() => {
    if (ended.signal.aborted) return;
    void runState(deps, specId).then((state) => {
      readsWithNoRow = state === 'no row' ? readsWithNoRow + 1 : 0;
      if (state === 'stopped' || readsWithNoRow >= READS_WITH_NO_ROW) ended.abort();
    });
  }, checkMs);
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
  const untilEnd = parsed.flag('until-end') === true;
  const { followProgress, lineOrigin, ProgressRows, progressLogPath } = await progressLogFile();
  const ended = new AbortController();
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
  const runCheck = untilEnd ? endWhenRunStops(deps, id, ended, runCheckMs) : undefined;
  try {
    await followProgress({
      path: progressLogPath(homeOf(deps.env), id),
      print: (line) => take(line, true),
      earlier: (line) => take(line, false),
      ...(actor === undefined ? {} : { keep: (line: string) => lineOrigin(line)?.agentKey === actor }),
      signal: AbortSignal.any([signal, ended.signal]),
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
    const home = homeOf(deps.env);
    const view: WatchView = (specId) =>
      process.stdout.isTTY ? fullExecutionView({ promptLine: false, redactor: new SecretRedactor(), shownKinds: SHOWN_KINDS, noColor: noColorOf(deps.env), route: route && { route, home, specId } }) : lineExecutionView(deps.print);
    try {
      return await watchProgress(deps, args, stop.signal, WATCH_POLL_MS, view, RUN_CHECK_MS);
    } finally {
      for (const signal of STOP_SIGNALS) process.off(signal, listener);
    }
  },
};
