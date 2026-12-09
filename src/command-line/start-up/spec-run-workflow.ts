import { physicalPlan } from '#engine/api';
import { SPEC_RUN_STEPS } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';

type WorkflowHost = typeof import('#bridges/workflow-host');

export type HostedMastra = ReturnType<WorkflowHost['hostMastra']>;

export async function specRunWorkflows() {
  const { planWorkflow } = await import('#bridges/workflow-host');
  return { specRun: planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS) };
}
