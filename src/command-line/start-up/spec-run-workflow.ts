import { physicalPlan } from '../../core/process-engine/api/index.ts';
import { SPEC_RUN_STEPS } from '../../processes/spec-flow/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';

type WorkflowHost = typeof import('../../bridges/workflow-host/index.ts');

export type HostedMastra = ReturnType<WorkflowHost['hostMastra']>;

export async function specRunWorkflows() {
  const { planWorkflow } = await import('../../bridges/workflow-host/index.ts');
  return { specRun: planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS) };
}
