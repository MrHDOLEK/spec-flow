import { type Component, truncateToWidth } from '@earendil-works/pi-tui';
import type { PermissionMode } from '../flow-contracts/permission-modes.ts';
import type { ViewRow } from '../flow-contracts/run-view.ts';
import { costText } from '../run-progress/progress-line.ts';
import { ageText } from '../run-progress/run-activity.ts';
import { rowWho, tokensText } from './progress-rows.ts';
import { dim } from './view-styles.ts';

const SEPARATOR = ' · ';

export type StatusPlace = { specId: string | undefined; rows: readonly ViewRow[]; elapsedMs: number; now: number; mode?: PermissionMode };

function actorText(row: ViewRow, now: number): string {
  const parts = [rowWho(row), row.step];
  if (row.usedTokens !== undefined && row.limitTokens !== undefined) parts.push(`${tokensText(row.usedTokens)}/${tokensText(row.limitTokens)}`);
  if (row.costUsd !== undefined) parts.push(costText(row.costUsd));
  if (row.lastEventAt) parts.push(`idle ${ageText(now - row.lastEventAt.getTime())}`);
  return parts.join(' ');
}

export function statusText(place: StatusPlace): string {
  const parts = [...(place.specId ? [place.specId] : []), ...(place.mode ? [`mode ${place.mode}`] : []), ...place.rows.map((row) => actorText(row, place.now)), ageText(place.elapsedMs)];
  return parts.join(SEPARATOR);
}

export class StatusLine implements Component {
  readonly #text: () => string;

  constructor(text: () => string) {
    this.#text = text;
  }

  render(width: number): string[] {
    return [truncateToWidth(dim(this.#text()), width)];
  }

  invalidate(): void {}
}
