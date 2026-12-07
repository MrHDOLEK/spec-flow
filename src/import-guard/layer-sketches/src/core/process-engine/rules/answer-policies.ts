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
