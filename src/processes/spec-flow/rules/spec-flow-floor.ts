import type { FloorCase, HumanFloor } from '../../../core/process-engine/rules/index.ts';
import { ALWAYS_WAITING_KINDS, DECISION_KINDS, type HumanRequest, type PolicyFacts } from '../../../core/process-engine/values/index.ts';
import { type Actor, ACTORS, OWNER_ONLY_KINDS, REQUEST_KIND, type SpecPlace } from '../values/index.ts';

const FLOOR_WORDS: readonly RegExp[] = [/\bmust not\b/i, /\bsecrets?\b/i, /\bpush(?:es|ed|ing)?\b/i, /\bpaid\b/i];

const KNOWN_KINDS: readonly string[] = DECISION_KINDS;
const FIXED_KINDS: readonly string[] = ALWAYS_WAITING_KINDS;

function questionOnFloor(request: HumanRequest): boolean {
  const { subkind } = request;
  if (subkind === undefined || !KNOWN_KINDS.includes(subkind) || FIXED_KINDS.includes(subkind)) return true;
  return FLOOR_WORDS.some((word) => word.test(request.text));
}

export const specFlowFloor: HumanFloor<SpecPlace> = (request, at) => {
  if (request.kind === REQUEST_KIND.stop) return false;
  if (request.kind !== REQUEST_KIND.question) return true;
  return at.humanRound || questionOnFloor(request);
};

export function questionWaits(request: HumanRequest, at: PolicyFacts<SpecPlace>): boolean {
  return specFlowFloor(request, at) || (request.subkind !== undefined && at.place.waitFor.includes(request.subkind));
}

function at(step: Actor, humanRound = false): PolicyFacts<SpecPlace> {
  return { step, stepIndex: ACTORS.indexOf(step), place: { waitFor: [] }, humanRound };
}

function question(text: string, subkind?: string): HumanRequest {
  return { kind: REQUEST_KIND.question, subkind, text, tags: [] };
}

export const FLOOR_CASES: readonly FloorCase<SpecPlace>[] = [
  ...ACTORS.flatMap((step) => OWNER_ONLY_KINDS.map((kind) => ({ request: { kind, text: kind, tags: [] }, at: at(step) }))),
  ...ACTORS.flatMap((step) => [
    { request: question('which risk do we take', 'risk'), at: at(step) },
    { request: question('which name'), at: at(step) },
    { request: question('which name', 'unknown-kind'), at: at(step) },
    { request: question('may we push the branch', 'plan'), at: at(step) },
    { request: question('which design', 'design'), at: at(step, true) },
  ]),
];
