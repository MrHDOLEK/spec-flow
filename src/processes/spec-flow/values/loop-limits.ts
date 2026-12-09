import { escapeRegex } from '../../../lib/regex-literal/index.ts';
import { CRITIC_RESTARTED, HAND_OFF_MISSING, HAND_OFF_WRITTEN } from './hand-off-lines.ts';
import { WORK_STARTED } from './live-ask-texts.ts';
import { datedLine } from './note-format.ts';

export const LIMIT_KINDS = ['reentries', 'rounds', 'critics', 'handOffs', 'criticRestarts'] as const;

export type LimitKind = (typeof LIMIT_KINDS)[number];

export const LOOP_LIMITS: Record<LimitKind, number> = { reentries: 3, rounds: 5, critics: 2, handOffs: 2, criticRestarts: 2 };

export type Extension = { kind: 'extension'; line: string } | { kind: 'refused'; message: string };

export type LimitPatterns = { counted: RegExp; since: RegExp | undefined; allowed: number; extension: RegExp; latestOnly: boolean };

export type LimitCount = { readonly kind: 'within' | 'reached'; readonly count: number; readonly allowed: number };

export const CRITIC_STARTED = 'critic started';

const WORK_STARTED_LINE = datedLine(WORK_STARTED);
const CRITIC_STARTED_LINE = datedLine(CRITIC_STARTED);
const CRITIC_RUN_STARTED = datedLine('(?:work started|critic started|boundary critic started|round [0-9]+:)');
const HAND_OFF_ENDS = `(?:${HAND_OFF_WRITTEN}|${HAND_OFF_MISSING})`;
const COUNTED: Record<LimitKind, RegExp> = {
  reentries: WORK_STARTED_LINE,
  rounds: datedLine('round [0-9]+:'),
  critics: CRITIC_STARTED_LINE,
  handOffs: datedLine(HAND_OFF_ENDS),
  criticRestarts: datedLine(CRITIC_RESTARTED),
};
const COUNTED_SINCE: Partial<Record<LimitKind, RegExp>> = {
  critics: WORK_STARTED_LINE,
  handOffs: WORK_STARTED_LINE,
  criticRestarts: CRITIC_RUN_STARTED,
};
const COUNTS_THE_LATEST: ReadonlySet<LimitKind> = new Set(['handOffs', 'criticRestarts']);
const EXTENSION = (kind: LimitKind) => datedLine(`limit extended: ${kind} ([0-9]+)$`);
const WHOLE_NUMBER = /^[0-9]+$/;

function countedPattern(kind: LimitKind, name: string | undefined): RegExp {
  if (kind !== 'handOffs' || name === undefined) return COUNTED[kind];
  return datedLine(`${HAND_OFF_ENDS}: ${escapeRegex(name)}$`);
}

export function limitPatterns(kind: LimitKind, name: string | undefined): LimitPatterns {
  return {
    counted: countedPattern(kind, name),
    since: COUNTED_SINCE[kind],
    allowed: LOOP_LIMITS[kind],
    extension: EXTENSION(kind),
    latestOnly: COUNTS_THE_LATEST.has(kind),
  };
}

export function reopenedLine(line: string): string {
  return `${WORK_STARTED}: ${line}`;
}

export function extensionLine(kind: LimitKind, attempts: string): Extension {
  if (!WHOLE_NUMBER.test(attempts)) {
    return { kind: 'refused', message: `an extension is a number of attempts, not '${attempts}'` };
  }
  return { kind: 'extension', line: `limit extended: ${kind} ${attempts}` };
}

export function limitReason(actor: string, kind: LimitKind, verdict: LimitCount, entryLine?: string, name?: string): string {
  if (kind === 'reentries') return `loop limit: ${actor} reentries (${entryLine ?? ''})`;
  const named = name === undefined ? kind : `${kind} ${name}`;
  return `loop limit: ${actor} ${named} ${verdict.count} of ${verdict.allowed}`;
}
