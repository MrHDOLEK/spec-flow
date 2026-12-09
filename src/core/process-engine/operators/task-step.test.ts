import { describe, expect, it } from 'vitest';
import { type BranchEnd, ONWARD } from './decided-loop.ts';
import { TaskStep, type TaskWork } from './task-step.ts';

function workOf(trail: string[], name: string, end: BranchEnd<string> = ONWARD): TaskWork<string> {
  return {
    run: async () => {
      trail.push(name);
      return end;
    },
  };
}

describe('task step', () => {
  it('runs each part once, in order, and ends with its done end', async () => {
    const trail: string[] = [];

    const end = await new TaskStep([workOf(trail, 'first'), workOf(trail, 'second')], 'done').run();

    expect({ end, trail }).toEqual({ end: 'done', trail: ['first', 'second'] });
  });

  it('a part that ends the step runs no later part', async () => {
    const trail: string[] = [];

    const end = await new TaskStep([workOf(trail, 'first', { kind: 'ended', end: 'refused' }), workOf(trail, 'second')], 'done').run();

    expect({ end, trail }).toEqual({ end: 'refused', trail: ['first'] });
  });
});
