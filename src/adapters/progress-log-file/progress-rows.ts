import type { ExecutionView } from '../../core/process-engine/io/index.ts';
import { ageText, contextOf, costText, ENDED, rowWho, STARTED, tokensText, type ViewEvent, type ViewRow } from '../../core/process-engine/values/index.ts';
import { costOf, readProgressLine } from './progress-line.ts';

export function rowText(row: ViewRow, now: Date): string {
  const context =
    row.usedTokens !== undefined && row.limitTokens !== undefined
      ? `context ${tokensText(row.usedTokens)} of ${tokensText(row.limitTokens)}`
      : 'context unknown';
  const idle = row.lastEventAt ? `idle ${ageText(now.getTime() - row.lastEventAt.getTime())}` : 'no event yet';
  return `${rowWho(row)} ${row.step} · ${context} · API-price estimate ${costText(row.costUsd)} · ${idle}`;
}

export class ProgressRows {
  readonly #rows = new Map<string, ViewRow>();
  readonly #ended = new Set<string>();

  take(line: string, specId?: string): ViewEvent[] {
    const events: ViewEvent[] = [{ kind: 'line', line }];
    const read = readProgressLine(line);
    if (!read) return events;
    const owner = read.slice ?? read.actor;
    if (read.what.startsWith(STARTED)) {
      const row: ViewRow = { agentKey: owner, stage: read.actor, step: read.step };
      if (read.slice !== undefined) row.lane = read.slice;
      const cost = this.#rows.get(owner)?.costUsd;
      if (cost !== undefined) row.costUsd = cost;
      this.#rows.set(owner, row);
      this.#ended.delete(owner);
    }
    const row = this.#rows.get(owner);
    if (!row) return events;
    row.step = read.step;
    row.lastEventAt = read.at;
    if (specId !== undefined) row.subject = specId;
    Object.assign(row, contextOf(read.what));
    const ended = read.what.startsWith(ENDED);
    const cost = ended ? costOf(read.what) : undefined;
    if (cost !== undefined) row.costUsd = (row.costUsd ?? 0) + cost;
    if (this.#ended.has(owner)) return events;
    events.push({ kind: 'row', row: { ...row } });
    if (ended) {
      this.#ended.add(owner);
      events.push({ kind: 'row-ended', agentKey: owner });
    }
    return events;
  }

  rows(): ViewRow[] {
    return [...this.#rows.values()].map((row) => ({ ...row }));
  }
}

export function showProgress(view: Pick<ExecutionView, 'show'>, rows = new ProgressRows()): (line: string, specId?: string) => void {
  return (line, specId) => {
    for (const event of rows.take(line, specId)) view.show(event);
  };
}
