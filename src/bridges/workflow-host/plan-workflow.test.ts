import { Mastra } from '@mastra/core';
import { describe, expect, it } from 'vitest';
import { physicalPlan } from '#engine/api';
import { SPEC_RUN_STEPS } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { planWorkflow, useHost } from './plan-workflow.ts';

describe('plan', () => {
  it('the host refuses a single step that has the id of a round, because only the round runs it', () => {
    const plan = physicalPlan(specFlow);
    const roundId = plan.find((step) => step.kind === 'repeat')?.id ?? '';

    const built = () => planWorkflow([...plan, { kind: 'single', id: roundId }], SPEC_RUN_STEPS);

    expect(built).toThrow(`the workflow host cannot build the single step ${roundId}`);
  });

  it('a refused claim ends the workflow with the refusal and no failed step', async () => {
    const refusal = 'ZZ-1: not started: the project hook asks the owner';
    useHost(async () => ({ open: async () => ({ kind: 'refused', message: refusal }) }));
    const mastra = new Mastra({ workflows: { specRun: planWorkflow(physicalPlan(specFlow), SPEC_RUN_STEPS) }, logger: false });
    const run = await mastra.getWorkflow('specRun').createRun();

    const result = await run.start({ inputData: { specId: 'ZZ-1', kind: 'start', acceptLines: false } });

    expect({ status: result.status, result: result.status === 'success' ? result.result : undefined }).toEqual({ status: 'success', result: { status: 'refused', message: refusal } });
  });
});
