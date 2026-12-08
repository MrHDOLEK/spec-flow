import type { AnswerPolicy } from '../../../core/process-engine/rules/index.ts';
import { AUTONOMY, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { agentAnswerer } from './agent-answers.ts';

const AUTO_TRAITS: SpecTraits = { reviewsAtEnd: true, opensPullRequest: true };

export const autoPolicy: AnswerPolicy<SpecPlace, SpecTraits> = {
  name: AUTONOMY.auto,
  agentAnswersSomewhere: true,
  traits: AUTO_TRAITS,
  agentAnswersAt: () => true,
  answerer: agentAnswerer(AUTO_TRAITS),
  describe: () => ({ title: AUTONOMY.auto, lines: ['agents answer at every step, inside the floor and auto.waitFor'], parts: [] }),
};
