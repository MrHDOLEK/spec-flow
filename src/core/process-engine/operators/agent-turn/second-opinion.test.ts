import { describe, expect, it } from 'vitest';
import { type BranchEnd, ONWARD } from '../decided-loop.ts';
import { type OpinionParts, SecondOpinion } from './second-opinion.ts';

type Opinion = { readonly ended: boolean; readonly text: string };

function partsOf(trail: string[], due: BranchEnd<string>, opinion: Opinion): OpinionParts<Opinion, string> {
  return {
    due: async () => {
      trail.push('due');
      return due;
    },
    asked: async () => {
      trail.push('asked');
      return opinion;
    },
    findings: (given) => (given.ended ? given.text : undefined),
    keep: async (findings) => {
      trail.push(`kept ${findings}`);
      return 'kept';
    },
    unheard: async (given) => {
      trail.push(`unheard ${given.text}`);
      return 'unheard';
    },
  };
}

describe('second opinion', () => {
  it('asks once and keeps the findings of an ended opinion', async () => {
    const trail: string[] = [];

    const end = await new SecondOpinion(partsOf(trail, ONWARD, { ended: true, text: 'two findings' })).opinion();

    expect({ end, trail }).toEqual({ end: 'kept', trail: ['due', 'asked', 'kept two findings'] });
  });

  it('keeps nothing of an opinion that did not end', async () => {
    const trail: string[] = [];

    const end = await new SecondOpinion(partsOf(trail, ONWARD, { ended: false, text: 'broke' })).opinion();

    expect({ end, trail }).toEqual({ end: 'unheard', trail: ['due', 'asked', 'unheard broke'] });
  });

  it('asks nothing when the opinion is not due', async () => {
    const trail: string[] = [];

    const end = await new SecondOpinion(partsOf(trail, { kind: 'ended', end: 'over the limit' }, { ended: true, text: 'two findings' })).opinion();

    expect({ end, trail }).toEqual({ end: 'over the limit', trail: ['due'] });
  });
});
