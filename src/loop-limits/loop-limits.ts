import { CRITIC_RESTARTED, HAND_OFF_MISSING, HAND_OFF_WRITTEN } from '../processes/spec-flow/values/index.ts';
import { datedLine } from '../flow-record/note-format.ts';
import { escapeRegex } from '../lib/regex-literal/index.ts';
import { type CountedLimit, countedVerdict, type LimitVerdict } from '../core/process-engine/rules/index.ts';

export const LIMIT_KINDS = ['reentries', 'rounds', 'critics', 'handOffs', 'criticRestarts'] as const;

export type LimitKind = (typeof LIMIT_KINDS)[number];

export const LOOP_LIMITS: Record<LimitKind, number> = { reentries: 3, rounds: 5, critics: 2, handOffs: 2, criticRestarts: 2 };

export type { LimitVerdict };

export type Extension = { kind: 'extension'; line: string } | { kind: 'refused'; message: string };

const WORK_STARTED = datedLine('work started');
const CRITIC_STARTED = datedLine('critic started');
const CRITIC_RUN_STARTED = datedLine('(?:work started|critic started|boundary critic started|round [0-9]+:)');
const HAND_OFF_ENDS = `(?:${HAND_OFF_WRITTEN}|${HAND_OFF_MISSING})`;
const COUNTED: Record<LimitKind, RegExp> = {
  reentries: WORK_STARTED,
  rounds: datedLine('round [0-9]+:'),
  critics: CRITIC_STARTED,
  handOffs: datedLine(HAND_OFF_ENDS),
  criticRestarts: datedLine(CRITIC_RESTARTED),
};
const COUNTED_SINCE: Partial<Record<LimitKind, RegExp>> = {
  critics: WORK_STARTED,
  handOffs: WORK_STARTED,
  criticRestarts: CRITIC_RUN_STARTED,
};
const COUNTS_THE_LATEST: ReadonlySet<LimitKind> = new Set(['handOffs', 'criticRestarts']);
const EXTENSION = (kind: LimitKind) => datedLine(`limit extended: ${kind} ([0-9]+)$`);
const WHOLE_NUMBER = /^[0-9]+$/;

function countedPattern(kind: LimitKind, name: string | undefined): RegExp {
  if (kind !== 'handOffs' || name === undefined) return COUNTED[kind];
  return datedLine(`${HAND_OFF_ENDS}: ${escapeRegex(name)}$`);
}

function countedLimit(kind: LimitKind, name: string | undefined): CountedLimit {
  return {
    counted: countedPattern(kind, name),
    since: COUNTED_SINCE[kind],
    allowed: LOOP_LIMITS[kind],
    extension: EXTENSION(kind),
    latestOnly: COUNTS_THE_LATEST.has(kind),
  };
}

export function limitVerdict(noteText: string, kind: LimitKind, name?: string): LimitVerdict {
  return countedVerdict(countedLimit(kind, name), noteText);
}

export function extensionLine(kind: LimitKind, attempts: string): Extension {
  if (!WHOLE_NUMBER.test(attempts)) {
    return { kind: 'refused', message: `an extension is a number of attempts, not '${attempts}'` };
  }
  return { kind: 'extension', line: `limit extended: ${kind} ${attempts}` };
}

export function limitReason(actor: string, kind: LimitKind, verdict: LimitVerdict, entryLine?: string, name?: string): string {
  if (kind === 'reentries') return `loop limit: ${actor} reentries (${entryLine ?? ''})`;
  const named = name === undefined ? kind : `${kind} ${name}`;
  return `loop limit: ${actor} ${named} ${verdict.count} of ${verdict.allowed}`;
}
