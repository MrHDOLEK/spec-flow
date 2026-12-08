import type { AnswerPolicy } from '../../../core/process-engine/rules/index.ts';
import type { PolicyFacts } from '../../../core/process-engine/values/index.ts';
import { ACTORS, AGENTS_ANSWER_UNTIL, AUTONOMY, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { agentAnswerer, HUMAN } from './agent-answers.ts';

const LAST_AGENT_STEP = ACTORS.indexOf(AGENTS_ANSWER_UNTIL);

const UNTIL_ARCHITECT_TRAITS: SpecTraits = { reviewsAtEnd: false, opensPullRequest: false };

const agentsAnswer = agentAnswerer(UNTIL_ARCHITECT_TRAITS);

function beforeTheLastStep(at: PolicyFacts<SpecPlace>): boolean {
  return at.stepIndex >= 0 && at.stepIndex < LAST_AGENT_STEP;
}

export const untilArchitectPolicy: AnswerPolicy<SpecPlace, SpecTraits> = {
  name: AUTONOMY.untilArchitect,
  agentAnswersSomewhere: true,
  traits: UNTIL_ARCHITECT_TRAITS,
  agentAnswersAt: beforeTheLastStep,
  answerer: (request, at) => (beforeTheLastStep(at) ? agentsAnswer(request, at) : HUMAN),
  describe: () => ({ title: AUTONOMY.untilArchitect, lines: [`agents answer before ${AGENTS_ANSWER_UNTIL}, a human from there on`], parts: [] }),
};
