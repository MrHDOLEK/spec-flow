import { describe, expect, it } from 'vitest';
import { answerPolicyNamed, ProcessComposer } from '../../../core/process-engine/api/index.ts';
import { type AnswerPolicy, wrapWithFloor } from '../../../core/process-engine/rules/index.ts';
import type { HumanRequest, PolicyFacts } from '../../../core/process-engine/values/index.ts';
import { ACTORS, AUTONOMY, LISTED_STOP, OWNER_ONLY_KINDS, REQUEST_KIND, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { untilArchitectPolicy } from './auto-until-architect.policy.ts';
import { autoPolicy } from './auto.policy.ts';
import { noautoPolicy } from './noauto.policy.ts';
import { FLOOR_CASES, specFlowFloor } from './spec-flow-floor.ts';

function at(stepIndex: number, waitFor: readonly string[] = [], humanRound = false): PolicyFacts<SpecPlace> {
  return { step: ACTORS[stepIndex] ?? '', stepIndex, place: { waitFor }, humanRound };
}

function question(text: string, subkind?: string, tags: readonly string[] = []): HumanRequest {
  return { kind: REQUEST_KIND.question, subkind, text, tags };
}

const SHIPPED = [autoPolicy, noautoPolicy, untilArchitectPolicy];

function chosen(name: string): AnswerPolicy<SpecPlace, SpecTraits> {
  const policy = SHIPPED.find((candidate) => candidate.name === name);
  if (policy === undefined) throw new Error(`${name} is not shipped`);
  return wrapWithFloor(policy, specFlowFloor);
}

const DESIGN = question('which layout', 'design');

describe('answer policies', () => {
  it.each([
    { name: AUTONOMY.auto, answers: ['agent-assumes', 'agent-assumes', 'agent-assumes', 'agent-assumes', 'agent-assumes'] },
    { name: AUTONOMY.noauto, answers: ['human', 'human', 'human', 'human', 'human'] },
    { name: AUTONOMY.untilArchitect, answers: ['agent-assumes', 'agent-assumes', 'human', 'human', 'human'] },
  ])('$name answers a design question at each step in turn as $answers', ({ name, answers }) => {
    const policy = chosen(name);

    const given = ACTORS.map((_step, index) => [policy.agentAnswersAt(at(index)), policy.answerer(DESIGN, at(index)).kind]);

    expect(given).toEqual(answers.map((kind) => [kind !== 'human', kind]));
  });

  it.each([
    { name: AUTONOMY.auto, given: [true, 'agent-assumes'] },
    { name: AUTONOMY.noauto, given: [false, 'human'] },
    { name: AUTONOMY.untilArchitect, given: [false, 'human'] },
  ])('$name at a step outside the ordered steps gives agentAnswersAt and the answerer of a design question as $given', ({ name, given }) => {
    const policy = chosen(name);
    const outside: PolicyFacts<SpecPlace> = { step: 'done', stepIndex: -1, place: { waitFor: [] }, humanRound: false };

    const answered = [policy.agentAnswersAt(outside), policy.answerer(DESIGN, outside).kind];

    expect(answered).toEqual(given);
  });

  it.each([
    { request: question('which risk do we take', 'risk'), answer: 'human' },
    { request: question('which layout'), answer: 'human' },
    { request: question('which layout', 'unknown-kind'), answer: 'human' },
    { request: question('which layout, as we must not push', 'design'), answer: 'human' },
    { request: question('which scope', 'scope'), answer: 'human' },
    { request: question('which layout', 'design', ['paid', 'gate-step']), answer: 'agent-assumes' },
    { request: { kind: REQUEST_KIND.stop, subkind: LISTED_STOP, text: 'git push origin', tags: [] }, answer: 'agent-lists' },
    { request: { kind: REQUEST_KIND.stop, subkind: 'blocks', text: 'blocked', tags: [] }, answer: 'human' },
    ...OWNER_ONLY_KINDS.map((kind) => ({ request: { kind, text: kind, tags: [] }, answer: 'human' })),
  ])('auto gives a $request.kind request of subkind $request.subkind, tagged $request.tags, to $answer', ({ request, answer }) => {
    const policy = chosen(AUTONOMY.auto);

    const answerer = policy.answerer(request, at(0, ['scope']));

    expect(answerer.kind).toBe(answer);
  });

  it('auto gives every question to a human while a human round is open', () => {
    const policy = chosen(AUTONOMY.auto);

    const answerer = policy.answerer(DESIGN, at(0, [], true));

    expect(answerer.kind).toBe('human');
  });

  it('the floor table passes the shipped policies, and refuses a weak variant and an unknown name', () => {
    const weak: AnswerPolicy<SpecPlace, SpecTraits> = { ...autoPolicy, name: 'weak', answerer: () => ({ kind: 'agent-assumes' }) };
    const definition = ProcessComposer.named<SpecPlace, SpecTraits>('copy').answers(...SHIPPED, weak).floor(specFlowFloor, FLOOR_CASES).compose();

    const choices = [...Object.values(AUTONOMY), 'weak', 'nearly-auto'].map((name) => answerPolicyNamed(definition, name).kind);

    expect(choices).toEqual(['chosen', 'chosen', 'chosen', 'refused', 'refused']);
  });
});
