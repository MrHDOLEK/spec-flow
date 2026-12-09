import { agentAnswersOffDefaultBranch } from '#engine/rules';
import { beforeItem, contextFrom, processNamed, routedSteps, when } from '#engine/dsl';
import { ACTORS, ARCHIVE_FACT, CLOSE_ITEM, CLOSE_SEQUENCE, PROCESS_NAME, SPEC_FLOW_SETTINGS, SPEC_ID_FORM, SPEC_KIT, SPEC_STEPS, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { RUN_STORAGE } from '../storage/index.ts';
import { PERMISSION_MODES } from '../io/permission-modes.ts';
import { autoPolicy } from '../rules/auto.policy.ts';
import { noautoPolicy } from '../rules/noauto.policy.ts';
import { untilArchitectPolicy } from '../rules/auto-until-architect.policy.ts';
import { FLOOR_CASES, specFlowFloor } from '../rules/spec-flow-floor.ts';
import { actorLoop, closeSteps, developerRound } from './spec-flow-steps.ts';

const [analyst, researcher, architect, developer, qa] = ACTORS;

export const specFlow = processNamed<SpecPlace, SpecTraits>(PROCESS_NAME)
  .state(RUN_STORAGE)
  .settings(SPEC_FLOW_SETTINGS)
  .permissions(...PERMISSION_MODES)
  .answers(autoPolicy, noautoPolicy, untilArchitectPolicy)
  .floor(specFlowFloor, FLOOR_CASES)
  .guard(agentAnswersOffDefaultBranch)
  .subjectForm(SPEC_ID_FORM)
  .context(contextFrom(SPEC_KIT.source, { folder: SPEC_KIT.folder }, { steps: ACTORS }))
  .after(when(ARCHIVE_FACT.chosen, beforeItem(CLOSE_SEQUENCE, CLOSE_ITEM.worktreeClosed, SPEC_KIT.archive, { to: ARCHIVE_FACT.place })))
  .step(routedSteps(SPEC_STEPS, [actorLoop(analyst), actorLoop(researcher), actorLoop(architect), developerRound(developer), actorLoop(qa), ...closeSteps()]))
  .compose();
