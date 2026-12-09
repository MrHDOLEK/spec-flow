import { agentStep, processNamed, routedSteps, secondOpinion, task } from '#engine/dsl';
import { CODING_STORAGE } from '../storage/index.ts';
import { CODING_BRIEF, CODING_PROCESS, CODING_RUNNER, CODING_STEP, TASK_ID_FORM, TEST_COMMAND_WORK } from '../values/index.ts';

export const coding = processNamed<undefined, undefined>(CODING_PROCESS)
  .state(CODING_STORAGE)
  .subjectForm(TASK_ID_FORM)
  .step(
    routedSteps(CODING_STEP.coding, [
      agentStep(CODING_STEP.coder, { brief: CODING_BRIEF.coder, runner: CODING_RUNNER.coder }),
      task(CODING_STEP.tests, TEST_COMMAND_WORK),
      secondOpinion(CODING_STEP.review, { of: CODING_STEP.coder, runner: CODING_RUNNER.reviewer }),
    ]),
  )
  .compose();
