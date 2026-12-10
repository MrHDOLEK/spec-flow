import { localTime } from '#lib/clock';
import { oneLine, type ProgressEvent, shortText } from '#engine/values';

const SHORT_KINDS = ['tool: ', 'text: ', 'result: '];

const COST_WHAT = /^ended: cost \$(\d+(?:\.\d+)?)$/;
const PROGRESS_LINE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([^\s/]+)(?:\/(\S+))? (\S+): (.*)$/;

export type ReadLine = { at: Date; actor: string; slice?: string; step: string; what: string };

export type ProgressLineFields = ReadLine & { specId: string };

export type LineOrigin = { readonly agentKey: string; readonly what: string; readonly at: Date; readonly stage: string; readonly step: string; readonly lane?: string };

export function progressLineFields(event: ProgressEvent): ProgressLineFields {
  const { at, subject, stage, lane, step, what } = event;
  return lane === undefined ? { at, specId: subject, actor: stage, step, what } : { at, specId: subject, actor: stage, slice: lane, step, what };
}

export function progressLine(fields: ProgressLineFields): string {
  const who = fields.slice ? `${fields.actor}/${fields.slice}` : fields.actor;
  return `${localTime(fields.at, true)} ${who} ${fields.step || '-'}: ${oneLine(fields.what)}`;
}

export function shortWhat(what: string): string {
  const kind = SHORT_KINDS.find((prefix) => what.startsWith(prefix));
  return kind === undefined ? what : `${kind}${shortText(what.slice(kind.length))}`;
}

export function readProgressLine(line: string): ReadLine | undefined {
  const found = PROGRESS_LINE.exec(line);
  if (!found) return undefined;
  const [, year, month, day, hours, minutes, seconds, actor = '', slice, step = '', what = ''] = found;
  const at = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds));
  return slice === undefined ? { at, actor, step, what } : { at, actor, slice, step, what };
}

export function lineOrigin(line: string): LineOrigin | undefined {
  const read = readProgressLine(line);
  if (!read) return undefined;
  const origin = { agentKey: read.slice ?? read.actor, what: read.what, at: read.at, stage: read.actor, step: read.step };
  return read.slice === undefined ? origin : { ...origin, lane: read.slice };
}

export function costOf(what: string): number | undefined {
  const found = COST_WHAT.exec(what);
  return found ? Number(found[1]) : undefined;
}
