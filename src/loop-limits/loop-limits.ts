import { CRITIC_RESTARTED, HAND_OFF_MISSING, HAND_OFF_WRITTEN } from '../flow-contracts/context-hand-off.ts';
import { datedLine } from '../flow-record/note-format.ts';
import { escapeRegex } from '../regex-literal/regex-literal.ts';

export const LIMIT_KINDS = ['reentries', 'rounds', 'critics', 'handOffs', 'criticRestarts'] as const;

export type LimitKind = (typeof LIMIT_KINDS)[number];

export const LOOP_LIMITS: Record<LimitKind, number> = { reentries: 3, rounds: 5, critics: 2, handOffs: 2, criticRestarts: 2 };

export type LimitVerdict =
  | { kind: 'within'; count: number; allowed: number }
  | { kind: 'reached'; count: number; allowed: number };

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

function linesSince(lines: string[], start: RegExp): string[] {
  let from = 0;
  lines.forEach((line, index) => {
    if (start.test(line)) from = index;
  });
  return lines.slice(from);
}

function countedLines(noteText: string, kind: LimitKind): string[] {
  const lines = noteText.split('\n');
  const since = COUNTED_SINCE[kind];
  return since ? linesSince(lines, since) : lines;
}

function countedPattern(kind: LimitKind, name: string | undefined): RegExp {
  if (kind !== 'handOffs' || name === undefined) return COUNTED[kind];
  return datedLine(`${HAND_OFF_ENDS}: ${escapeRegex(name)}$`);
}

export function limitCount(noteText: string, kind: LimitKind, name?: string): number {
  const pattern = countedPattern(kind, name);
  return countedLines(noteText, kind).filter((line) => pattern.test(line)).length;
}

export function allowedCount(noteText: string, kind: LimitKind): number {
  const pattern = EXTENSION(kind);
  return countedLines(noteText, kind).reduce((allowed, line) => {
    const match = pattern.exec(line);
    return match ? allowed + Number(match[1]) : allowed;
  }, LOOP_LIMITS[kind]);
}

export function limitVerdict(noteText: string, kind: LimitKind, name?: string): LimitVerdict {
  const count = limitCount(noteText, kind, name);
  const allowed = allowedCount(noteText, kind);
  const reached = COUNTS_THE_LATEST.has(kind) ? count > allowed : count >= allowed;
  return { kind: reached ? 'reached' : 'within', count, allowed };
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
