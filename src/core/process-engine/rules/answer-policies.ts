import type { Describable } from '../descriptions/index.ts';
import type { Answerer, HumanRequest, PolicyFacts } from '../values/index.ts';

export interface AnswerPolicy<Place, Traits> extends Describable {
  readonly name: string;
  readonly agentAnswersSomewhere: boolean;
  readonly traits: Traits;
  agentAnswersAt(at: PolicyFacts<Place>): boolean;
  answerer(request: HumanRequest, at: PolicyFacts<Place>): Answerer;
}

export type HumanFloor<Place> = (request: HumanRequest, at: PolicyFacts<Place>) => boolean;

export type FloorCase<Place> = { readonly request: HumanRequest; readonly at: PolicyFacts<Place> };

const HUMAN: Answerer = { kind: 'human' };

export function policyFloor<Place, Traits>(
  policies: readonly AnswerPolicy<Place, Traits>[],
  floor: HumanFloor<Place>,
  cases: readonly FloorCase<Place>[],
): readonly string[] {
  return policies.flatMap((policy) =>
    cases
      .filter((floorCase) => floor(floorCase.request, floorCase.at))
      .filter((floorCase) => policy.answerer(floorCase.request, floorCase.at).kind !== 'human')
      .map((floorCase) => `the answer policy ${policy.name} lets an agent answer a ${floorCase.request.kind} request at ${floorCase.at.step}, which the floor keeps for a human`),
  );
}

export function wrapWithFloor<Place, Traits>(policy: AnswerPolicy<Place, Traits>, floor: HumanFloor<Place>): AnswerPolicy<Place, Traits> {
  return {
    name: policy.name,
    agentAnswersSomewhere: policy.agentAnswersSomewhere,
    traits: policy.traits,
    agentAnswersAt: (at) => policy.agentAnswersAt(at),
    answerer: (request, at) => (floor(request, at) ? HUMAN : policy.answerer(request, at)),
    describe: () => ({ title: `${policy.name}, inside the floor`, lines: [], parts: [policy.describe()] }),
  };
}
