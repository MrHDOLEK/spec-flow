import { describe, expect, it } from 'vitest';
import { specRun } from '../bridges/workflow-host/index.ts';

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

describe('specRun shape', () => {
  it('runs the claim, three actors, developer rounds until a round ends the developer step, then qa, the close and the post-mortem', () => {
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
