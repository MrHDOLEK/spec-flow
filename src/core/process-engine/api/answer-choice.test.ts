import { describe, expect, it } from 'vitest';
import type { AnswerPolicy } from '../rules/index.ts';
import type { HumanRequest, PolicyFacts } from '../values/index.ts';
import { answerPolicyNamed } from './answer-choice.ts';
import { ProcessComposer } from './process-composer.ts';

const GATE: HumanRequest = { kind: 'gate', text: 'may the gate open', tags: [] };

const FIRST_STEP: PolicyFacts<unknown> = { step: 'first', stepIndex: 0, place: undefined, humanRound: false };

const alwaysAssumes: AnswerPolicy<unknown, unknown> = {
  name: 'always-assumes',
  agentAnswersSomewhere: true,
  traits: {},
  agentAnswersAt: () => true,
  answerer: () => ({ kind: 'agent-assumes' }),
  describe: () => ({ title: 'always-assumes', lines: [], parts: [] }),
};

describe('answer choice', () => {
  it('a chosen policy gives a human each request of the floor, also one that no floor case lists', () => {
    const definition = ProcessComposer.named<unknown, unknown>('probe')
      .answers(alwaysAssumes)
      .floor((request) => request.kind === GATE.kind, [])
      .compose();

    const chosen = answerPolicyNamed(definition, alwaysAssumes.name);

    expect(chosen.kind === 'chosen' ? chosen.policy.answerer(GATE, FIRST_STEP).kind : chosen.reason).toBe('human');
  });
});
