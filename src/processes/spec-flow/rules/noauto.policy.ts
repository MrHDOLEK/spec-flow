import type { AnswerPolicy } from '#engine/rules';
import { AUTONOMY, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { HUMAN } from './agent-answers.ts';

export const noautoPolicy: AnswerPolicy<SpecPlace, SpecTraits> = {
  name: AUTONOMY.noauto,
  agentAnswersSomewhere: false,
  traits: { reviewsAtEnd: false, opensPullRequest: false },
  agentAnswersAt: () => false,
  answerer: () => HUMAN,
  describe: () => ({ title: AUTONOMY.noauto, lines: ['a human answers every request'], parts: [] }),
};
