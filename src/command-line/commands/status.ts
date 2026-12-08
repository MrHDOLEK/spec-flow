import { parsedArguments } from '../../lib/command-help/index.ts';
import { ACTORS, logLines } from '../../processes/spec-flow/values/index.ts';
import { SPEC_LOG } from '../../mastra/workflows/flow-record-port.ts';
import { type RunSnapshot, statusLine } from '../../mastra/workflows/run-store.ts';
import { lastProgressLine, progressLines, progressLogPath } from '../../run-progress/progress-log.ts';
import { ProgressRows, rowText } from '../../run-view/progress-rows.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { formedId } from './spec-id-argument.ts';

async function status(deps: CliDeps, positionals: string[], history: boolean): Promise<number> {
  const [id] = positionals;
  if (positionals.length > 1) throw new UsageError('status takes at most one spec ID');
  if (history && !id) throw new UsageError('status --history takes one spec ID');
  if (id !== undefined) formedId(id, 'status');
  const snapshots = await deps.store().bySpec();
  const latest = new Map<string, RunSnapshot>();
  for (const snapshot of snapshots) latest.set(snapshot.specId, snapshot);
  const shown = id ? [latest.get(id)].filter((snapshot): snapshot is RunSnapshot => snapshot !== undefined) : [...latest.values()];
  if (shown.length === 0) deps.print(id ? `${id}: no run` : 'no runs');
  for (const snapshot of shown) {
    deps.print(statusLine(snapshot));
    if (!deps.env.HOME) continue;
    const path = progressLogPath(deps.env.HOME, snapshot.specId);
    const last = lastProgressLine(path);
    if (last) deps.print(`  last: ${last}`);
    const rows = new ProgressRows();
    for (const line of progressLines(path)) rows.take(line);
    const now = new Date();
    for (const row of rows.rows()) deps.print(`  ${rowText(row, now)}`);
  }
  if (!history || !id) return EXIT.done;
  const record = await deps.flow.record(id);
  for (const note of ACTORS) {
    const lines = logLines(await record.noteText(note));
    if (lines.length === 0) continue;
    deps.print(`## ${note}`);
    for (const line of lines) deps.print(line);
  }
  deps.print(`## ${SPEC_LOG}`);
  for (const line of await record.specLog()) deps.print(line);
  return EXIT.done;
}

const spec: CliCommandSpec = {
  name: 'status',
  group: 'Inspect',
  headline: 'Show the latest run of each spec, or of one.',
  description:
    'Prints one line per spec with the status, the actor, the step and the stop of its latest run. Under it come the last progress line and a row per actor and slice.',
  arguments: [{ name: 'ID', description: 'The spec ID, such as AG-9. Without it, every spec with a run shows.', required: false }],
  options: [{ name: 'history', type: 'boolean', description: 'Add every log line of the notes and of the spec file. It needs an ID.' }],
  examples: [
    { command: 'spec-run status', description: 'Show the latest run of each spec.' },
    { command: 'spec-run status AG-9 --history', description: 'Show the run of AG-9 and every log line of its notes.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    return status(deps, parsed.positionals, parsed.flag('history') === true);
  },
};
