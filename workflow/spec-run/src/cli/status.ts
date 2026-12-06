import { parseArgs } from 'node:util';
import { ACTORS, logLines } from '../flow-record/note-format.ts';
import { SPEC_LOG } from '../mastra/workflows/flow-record-port.ts';
import { type RunSnapshot, statusLine } from '../mastra/workflows/run-store.ts';
import { lastProgressLine, progressLines, progressLogPath } from '../run-progress/progress-log.ts';
import { ProgressRows, rowText } from '../run-view/progress-rows.ts';
import { type CliCommand, type CliDeps, EXIT, UsageError } from './cli-command.ts';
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

export const command: CliCommand = {
  usage: ['status [<ID>] [--history]'],
  run: async (args, deps) => {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { history: { type: 'boolean' } } });
    return status(deps, positionals, values.history === true);
  },
};
