import { homedir } from 'node:os';
import { parsedArguments } from '../../lib/command-help/index.ts';
import type { ExecutionViewFactory } from '../../core/process-engine/api/index.ts';
import { readStatus } from '../../mastra/workflows/run-store.ts';
import { followProgress } from '../../run-progress/progress-follow.ts';
import { readProgressLine } from '../../run-progress/progress-line.ts';
import { progressLogPath } from '../../run-progress/progress-log.ts';
import { ProgressRows } from '../../run-view/progress-rows.ts';
import { fullExecutionView, lineExecutionView } from '../start-up/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

export const WATCH_LINES = 20;
export const WATCH_POLL_MS = 250;
export const RUN_CHECK_MS = 2000;
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const NO_PROMPTS = { answer: () => {}, idleLine: () => {} };

const spec: CliCommandSpec = {
  name: 'watch',
  group: 'Inspect',
  headline: 'Follow the progress log of a spec.',
  description: `Prints the last ${WATCH_LINES} lines of the progress log of a spec, then each new line, until you stop it with Ctrl-C.`,
  arguments: [{ name: 'ID', description: 'The spec ID, such as AG-9.', required: true }],
  options: [
    { name: 'actor', type: 'string', value: 'name', description: 'Show the lines of this actor or slice only.' },
    { name: 'until-end', type: 'boolean', description: 'Stop when the row of the actor ends or the run stops. It needs --actor.' },
  ],
  examples: [
    { command: 'spec-run watch AG-9', description: 'Follow every line of the run of AG-9.' },
    { command: 'spec-run watch AG-9 --actor developer --until-end', description: 'Follow the developer until its row ends.' },
  ],
};

function ownerOf(line: string): string | undefined {
  const read = readProgressLine(line);
  return read ? (read.slice ?? read.actor) : undefined;
}

async function runStopped(deps: CliDeps, specId: string): Promise<boolean> {
  const latest = await deps.store().latest(specId);
  return latest !== undefined && readStatus(latest) !== 'running';
}

function endWhenRunStops(deps: CliDeps, specId: string, ended: AbortController, checkMs: number): NodeJS.Timeout {
  return setInterval(() => {
    runStopped(deps, specId).then(
      (stopped) => {
        if (stopped) ended.abort();
      },
      () => {},
    );
  }, checkMs);
}

export async function watchProgress(
  deps: CliDeps,
  args: string[],
  signal: AbortSignal,
  pollMs: number,
  view?: ExecutionViewFactory,
  runCheckMs = pollMs,
): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const id = formedId(oneId(parsed.positionals, 'watch'), 'watch');
  const actor = parsed.text('actor');
  const untilEnd = parsed.flag('until-end') === true;
  if (untilEnd && actor === undefined) throw new UsageError('watch --until-end needs --actor <name>');
  const ended = new AbortController();
  const shown = (view ?? (await lineExecutionView(deps.print)))(NO_PROMPTS);
  const rows = new ProgressRows();
  let open = true;
  const take = (line: string, print: boolean) => {
    for (const event of rows.take(line, id)) {
      if (event.kind === 'row') open = true;
      if (event.kind === 'row-ended') open = false;
      if (print || event.kind !== 'line') shown.show(event);
    }
    if (untilEnd && !open) queueMicrotask(() => !open && ended.abort());
  };
  const runCheck = untilEnd ? endWhenRunStops(deps, id, ended, runCheckMs) : undefined;
  try {
    await followProgress({
      path: progressLogPath(deps.env.HOME ?? homedir(), id),
      print: (line) => take(line, true),
      earlier: (line) => take(line, false),
      ...(actor === undefined ? {} : { keep: (line: string) => ownerOf(line) === actor }),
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
    const view = process.stdout.isTTY ? await fullExecutionView({ promptLine: false, redactor: new SecretRedactor() }) : await lineExecutionView(deps.print);
    try {
      return await watchProgress(deps, args, stop.signal, WATCH_POLL_MS, view, RUN_CHECK_MS);
    } finally {
      for (const signal of STOP_SIGNALS) process.off(signal, listener);
    }
  },
};
