import { type AnswerPolicy, policyFloor, wrapWithFloor } from '../rules/index.ts';
import type { ProcessDefinition } from './process-composer.ts';

export type AnswerChoice<Place, Traits> = { readonly kind: 'chosen'; readonly policy: AnswerPolicy<Place, Traits> } | { readonly kind: 'refused'; readonly reason: string };

export function answerPolicyNamed<Place, Traits>(definition: ProcessDefinition<Place, Traits>, name: string): AnswerChoice<Place, Traits> {
  const policy = definition.answers.find((candidate) => candidate.name === name);
  if (policy === undefined) {
    const names = definition.answers.map((candidate) => candidate.name).join(', ');
    return { kind: 'refused', reason: `${name} is no answer policy of ${definition.name}: use one of ${names}` };
  }
  const refusals = policyFloor([policy], definition.floor, definition.floorCases);
  if (refusals.length > 0) return { kind: 'refused', reason: refusals.join('; ') };
  return { kind: 'chosen', policy: wrapWithFloor(policy, definition.floor) };
}
