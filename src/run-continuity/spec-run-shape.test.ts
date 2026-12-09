import { describe, expect, it } from 'vitest';
import { specRunWorkflows } from '../command-line/start-up/index.ts';
import { type HostStep, physicalPlan } from '../core/process-engine/api/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';

const { specRun } = await specRunWorkflows();

type FlowEntry = {
  type: string;
  step?: { id: string; serializedStepFlow?: FlowEntry[]; step?: { id: string } };
  loopType?: string;
  serializedCondition?: { id: string };
};

type ShapeNode = string | { forEach: string } | { repeat: string; until: string; steps: ShapeNode[] };

function shapeOf(flow: readonly FlowEntry[]): ShapeNode[] {
  return flow.map((entry): ShapeNode => {
    if (entry.type === 'step') return entry.step?.id ?? '';
    if (entry.type === 'foreach') return { forEach: entry.step?.step?.id ?? '' };
    if (entry.type === 'loop' && entry.loopType === 'dountil') {
      return { repeat: entry.step?.id ?? '', until: entry.serializedCondition?.id ?? '', steps: shapeOf(entry.step?.serializedStepFlow ?? []) };
    }
    return `unknown ${entry.type}`;
  });
}

function hostShapeOf(steps: readonly HostStep[]): ShapeNode[] {
  return steps.map((step): ShapeNode => {
    if (step.kind === 'single') return step.id;
    if (step.kind === 'per-item') return { forEach: step.id };
    return { repeat: step.id, until: step.until, steps: hostShapeOf(step.steps) };
  });
}

describe('plan equals specRun shape', () => {
  it('the host steps that the planner cuts from specFlow equal the steps of the workflow specRun that the host builds', () => {
    const built = shapeOf(specRun.serializedStepGraph as unknown as FlowEntry[]);

    const planned = hostShapeOf(physicalPlan(specFlow));

    expect(planned).toEqual(built);
  });
});

describe('specRun shape', () => {
  it('the workflow that the host builds from the plan of specFlow runs the claim, three actors, developer rounds until a round ends the developer step, then qa, the close and the post-mortem', () => {
    const flow = specRun.serializedStepGraph as unknown as FlowEntry[];

    const shape = shapeOf(flow);

    expect(shape).toEqual([
      'claim',
      'analyst',
      'researcher',
      'architect',
      { repeat: 'developer', until: 'developer-condition', steps: ['developer-lead', { forEach: 'developer-slice' }, 'developer-join'] },
      'qa',
      'close',
      'postmortem',
    ]);
  });
});
