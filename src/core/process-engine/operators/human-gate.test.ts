import { describe, expect, it } from 'vitest';
import { type GateAsked, HumanGate, type GateParts } from './human-gate.ts';

function partsOf(asked: GateAsked<string, string>, trail: string[]): GateParts<string, string, string> {
  return {
    ask: async () => {
      trail.push('ask');
      return asked;
    },
    hold: async (waiting) => {
      trail.push(`hold ${waiting}`);
    },
    held: async (waiting) => {
      trail.push(`held ${waiting}`);
      return 'held end';
    },
    passed: async (answer) => {
      trail.push(`passed ${answer}`);
      return 'passed end';
    },
  };
}

describe('human gate', () => {
  it('an answer passes the gate with that answer and holds nothing', async () => {
    const trail: string[] = [];

    const end = await new HumanGate('gate', partsOf({ kind: 'answered', answer: 'accept' }, trail)).pass();

    expect({ end, trail }).toEqual({ end: 'passed end', trail: ['ask', 'passed accept'] });
  });

  it('an away human holds the gate with what waits before it ends held, and passes nothing', async () => {
    const trail: string[] = [];

    const end = await new HumanGate('gate', partsOf({ kind: 'away', waiting: 'A1' }, trail)).pass();

    expect({ end, trail }).toEqual({ end: 'held end', trail: ['ask', 'hold A1', 'held A1'] });
  });
});
