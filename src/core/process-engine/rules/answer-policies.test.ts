import { describe, expect, it } from 'vitest';
import type { Answerer, HumanRequest, PolicyFacts } from '../values/index.ts';
import { type AnswerPolicy, type FloorCase, type HumanFloor, policyFloor, wrapWithFloor } from './answer-policies.ts';
import { countedVerdict, type CountedLimit } from './counted-limit.ts';
import { stopDecision } from './stop-policy.ts';

type Place = { readonly late: boolean };

const AGENT: Answerer = { kind: 'agent-assumes' };
const HUMAN: Answerer = { kind: 'human' };

const LATE_FLOOR: HumanFloor<Place> = (request, at) => request.kind === 'risk' || at.place.late;

function facts(late: boolean): PolicyFacts<Place> {
  return { step: 'second', stepIndex: 1, place: { late }, humanRound: false };
}

function request(kind: string): HumanRequest {
  return { kind, text: `a ${kind} request`, tags: [] };
}

const CASES: readonly FloorCase<Place>[] = [
  { request: request('risk'), at: facts(false) },
  { request: request('naming'), at: facts(true) },
  { request: request('naming'), at: facts(false) },
];

function policy(name: string, answerer: (request: HumanRequest, at: PolicyFacts<Place>) => Answerer): AnswerPolicy<Place, null> {
  return {
    name,
    agentAnswersSomewhere: true,
    traits: null,
    agentAnswersAt: () => true,
    answerer,
    describe: () => ({ title: name, lines: [], parts: [] }),
  };
}

const LIMIT: CountedLimit = { counted: /^- tried$/, since: /^- restarted$/, allowed: 2, extension: /^- extended ([0-9]+)$/, latestOnly: false };

describe('answer policies', () => {
  it('the floor refuses a policy that lets an agent answer a floor case, and passes one that leaves the floor to a human', () => {
    const weak = policy('weak', () => AGENT);
    const careful = policy('careful', (asked, at) => (LATE_FLOOR(asked, at) ? HUMAN : AGENT));

    const refusals = policyFloor([weak, careful], LATE_FLOOR, CASES);

    expect(refusals).toEqual([
      'the answer policy weak lets an agent answer a risk request at second, which the floor keeps for a human',
      'the answer policy weak lets an agent answer a naming request at second, which the floor keeps for a human',
    ]);
  });

  it('a policy wrapped with the floor gives each floor case to a human and keeps its own answer elsewhere', () => {
    const wrapped = wrapWithFloor(policy('weak', () => AGENT), LATE_FLOOR);

    const answers = CASES.map((floorCase) => wrapped.answerer(floorCase.request, floorCase.at).kind);

    expect(answers).toEqual(['human', 'human', 'agent-assumes']);
  });

  it.each([
    { text: '- tried\n- tried', kind: 'reached', count: 2, allowed: 2 },
    { text: '- tried\n- tried\n- restarted\n- tried', kind: 'within', count: 1, allowed: 2 },
    { text: '- tried\n- tried\n- extended 1', kind: 'within', count: 2, allowed: 3 },
  ])('a counted limit over $count lines of $allowed allowed is $kind', ({ text, kind, count, allowed }) => {
    const verdict = countedVerdict(LIMIT, text);

    expect(verdict).toEqual({ kind, count, allowed });
  });

  it('a counted limit on the latest only is reached past the allowed count', () => {
    const latest = { ...LIMIT, latestOnly: true };

    const verdicts = [countedVerdict(latest, '- tried\n- tried').kind, countedVerdict(latest, '- tried\n- tried\n- tried').kind];

    expect(verdicts).toEqual(['within', 'reached']);
  });

  it('a stop names a known stop that an agent calls with one line, and the answerer decides between suspend and the list', () => {
    const names = { known: ['blocks', 'push', 'limit'], agentCalled: ['blocks', 'push'] };

    const decisions = [
      stopDecision(names, 'nap', 'tired', HUMAN),
      stopDecision(names, 'limit', 'tired', HUMAN),
      stopDecision(names, 'blocks', 'one\ntwo', HUMAN),
      stopDecision(names, 'blocks', ' stuck ', HUMAN),
      stopDecision(names, 'push', 'git push', { kind: 'agent-lists' }),
    ];

    expect(decisions).toEqual([
      { kind: 'unknown' },
      { kind: 'not-agent-called' },
      { kind: 'not-one-line' },
      { kind: 'suspend', line: 'stuck' },
      { kind: 'listed', line: 'git push' },
    ]);
  });
});
