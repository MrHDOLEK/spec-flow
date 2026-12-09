import { describe, expect, it } from 'vitest';
import { physicalPlan } from '../../core/process-engine/api/index.ts';
import { SPEC_RUN_STEPS } from '../../processes/spec-flow/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { planWorkflow } from './plan-workflow.ts';

describe('plan', () => {
  it('the host refuses a single step that has the id of a round, because only the round runs it', () => {
    const plan = physicalPlan(specFlow);
    const roundId = plan.find((step) => step.kind === 'repeat')?.id ?? '';

    const built = () => planWorkflow([...plan, { kind: 'single', id: roundId }], SPEC_RUN_STEPS);

    expect(built).toThrow(`the workflow host cannot build the single step ${roundId}`);
  });
});
