import { ProcessComposer } from '../../../core/process-engine/api/index.ts';
import { agentAnswersOffDefaultBranch } from '../../../core/process-engine/rules/index.ts';
import { PROCESS_NAME, SPEC_FLOW_SETTINGS, SPEC_ID_FORM, type SpecPlace, type SpecTraits } from '../values/index.ts';
import { askMode } from '../rules/ask.mode.ts';
import { autoMode } from '../rules/auto.mode.ts';
import { boundaryMode } from '../rules/boundary.mode.ts';
import { autoPolicy } from '../rules/auto.policy.ts';
import { noautoPolicy } from '../rules/noauto.policy.ts';
import { untilArchitectPolicy } from '../rules/auto-until-architect.policy.ts';
import { FLOOR_CASES, specFlowFloor } from '../rules/spec-flow-floor.ts';

export const specFlow = ProcessComposer.named<SpecPlace, SpecTraits>(PROCESS_NAME)
  .settings(SPEC_FLOW_SETTINGS)
  .permissions(askMode, autoMode, boundaryMode)
  .answers(autoPolicy, noautoPolicy, untilArchitectPolicy)
  .floor(specFlowFloor, FLOOR_CASES)
  .guard(agentAnswersOffDefaultBranch)
  .subjectForm(SPEC_ID_FORM)
  .compose();
