import { agentStep, processNamed, routedSteps, secondOpinion } from '#engine/dsl';
import { researchAskMode, researchCalls } from '../rules/index.ts';
import { RESEARCH_STORAGE } from '../storage/index.ts';
import { CHECK_STEP, RESEARCH_BRIEF, RESEARCH_PROCESS, RESEARCH_ROUTE, RESEARCH_RUNNERS, RESEARCH_SETTINGS, RESEARCHER_STEP, type ResearchPlace, TOPIC_FORM } from '../values/index.ts';

export const research = processNamed<ResearchPlace, undefined>(RESEARCH_PROCESS)
  .state(RESEARCH_STORAGE)
  .settings(RESEARCH_SETTINGS)
  .subjectForm(TOPIC_FORM)
  .rules(researchCalls)
  .permissions(researchAskMode)
  .step(
    routedSteps(RESEARCH_ROUTE, [
      agentStep(RESEARCHER_STEP, { brief: RESEARCH_BRIEF, runner: RESEARCH_RUNNERS.researcher }),
      secondOpinion(CHECK_STEP, { of: RESEARCHER_STEP, runner: RESEARCH_RUNNERS.secondModel }),
    ]),
  )
  .compose();
