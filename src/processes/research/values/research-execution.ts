import type { RowStatus, SubjectForm } from '#engine/values';
import type { LockPolicy } from '#lib/folder-lock';
import { RESEARCHER_STEP, type ResearchPlace } from './research-names.ts';

export type ResearchExecution = {
  readonly id: string;
  readonly key: string;
  readonly topic: string;
  readonly status: RowStatus;
  readonly pid: number;
  readonly step: ResearchPlace;
  readonly report: string;
  readonly verdict: string;
  readonly marks: readonly string[];
  readonly findings: readonly string[];
  readonly stops: readonly string[];
  readonly sessions: Readonly<Record<string, string>>;
};

const KEY_PREFIX = 'research-';
const TOPIC_LIMIT = 120;
const TOPIC_TEXT = /^[\p{L}\p{N}][\p{L}\p{N} _.-]*$/u;
const KEY_GAPS = /[^\p{L}\p{N}]+/gu;
const EDGE_DASHES = /^-+|-+$/g;

export const TOPIC_FORM: SubjectForm = {
  holds: (text): text is string => typeof text === 'string' && text.length <= TOPIC_LIMIT && TOPIC_TEXT.test(text),
  refusal: (text) => `not a research topic: ${String(text)}; a topic starts with a letter or a digit, holds letters, digits, spaces, _, . and -, and has at most ${TOPIC_LIMIT} characters`,
};

export function researchKeyOf(topic: string): string {
  return `${KEY_PREFIX}${topic.toLowerCase().replace(KEY_GAPS, '-').replace(EDGE_DASHES, '')}`;
}

export function researchIdOf(key: string, now: number, pid: number): string {
  return `${key}-${now.toString(36)}-${pid}`;
}

export function newResearch(id: string, key: string, topic: string, pid: number): ResearchExecution {
  return { id, key, topic, status: 'running', pid, step: RESEARCHER_STEP, report: '', verdict: '', marks: [], findings: [], stops: [], sessions: {} };
}

export const RESEARCH_LOCK_POLICY: LockPolicy = {
  holderFile: 'inside',
  liveHolderMs: Number.POSITIVE_INFINITY,
  strayOwnPid: 'dead',
  tries: 1,
  waitMs: 0,
  busy: (name) => new Error(`the research lock ${name} is held`),
};
