import { type Component, truncateToWidth } from '@earendil-works/pi-tui';
import { ageText, costText, type ModeName, rowWho, tokensText, type ViewRow } from '#engine/values';
import { PLAIN_PAINT, type ViewPaint } from './view-styles.ts';

const SEPARATOR = ' · ';
const WAITING_SIGN = '?';
const WORKING_SIGN = '●';
const REPLY_SIGN = '◆';
const DONE_SIGN = '✓';

export type StatusPlace = {
  subjectId: string | undefined;
  rows: readonly ViewRow[];
  elapsedMs: number;
  now: number;
  mode?: ModeName;
  waiting?: readonly string[];
  replying?: string;
  done?: readonly string[];
  who?: (row: ViewRow) => string;
};

function rowStatus(row: ViewRow, place: StatusPlace, paint: ViewPaint): string {
  const meters = [row.step];
  if (row.usedTokens !== undefined && row.limitTokens !== undefined) meters.push(`${tokensText(row.usedTokens)}/${tokensText(row.limitTokens)}`);
  if (row.costUsd !== undefined) meters.push(costText(row.costUsd));
  if (row.lastEventAt) meters.push(`idle ${ageText(place.now - row.lastEventAt.getTime())}`);
  return `${paint.agent(`${WORKING_SIGN} ${(place.who ?? rowWho)(row)}`)}${paint.meta(` ${meters.join(' ')}`)}`;
}

export function statusText(place: StatusPlace, paint: ViewPaint = PLAIN_PAINT): string {
  const parts = [
    ...(place.waiting ?? []).map((who) => paint.waiting(`${WAITING_SIGN} ${who} waiting for you`)),
    ...place.rows.map((row) => rowStatus(row, place, paint)),
    ...(place.replying ? [paint.reply(`${REPLY_SIGN} ${place.replying} answering`)] : []),
    ...(place.subjectId ? [paint.meta(place.subjectId)] : []),
    ...(place.mode ? [paint.meta(`mode ${place.mode}`)] : []),
    ...(place.done ?? []).map((who) => paint.done(`${DONE_SIGN} ${who} done`)),
    paint.meta(ageText(place.elapsedMs)),
  ];
  return parts.join(paint.meta(SEPARATOR));
}

export class StatusLine implements Component {
  readonly #text: () => string;

  constructor(text: () => string) {
    this.#text = text;
  }

  render(width: number): string[] {
    return [truncateToWidth(this.#text(), width)];
  }

  invalidate(): void {}
}
