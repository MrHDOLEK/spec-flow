import { describe, expect, it } from 'vitest';
import type { Runner } from '#engine/api';
import { askedChecks } from './research-launch.ts';

const MODEL_RUNNER: Runner = 'mastra-agent';

function namedChecks(asked: string[]) {
  const named = (name: string) => () => {
    asked.push(name);
    return { check: async () => ({ kind: 'ok' as const }) };
  };
  return { codingAgent: named('coding agent CLI'), modelAgent: named('model agent package') };
}

describe('research runner check', () => {
  it.each<[readonly Runner[], readonly string[]]>([
    [['claude-code', 'claude-code'], ['coding agent CLI']],
    [['mastra-agent', 'mastra-agent'], ['model agent package']],
    [['claude-code', 'mastra-agent'], ['coding agent CLI', 'model agent package']],
  ])('askedChecks: profiles on %j ask only the checks %j of the runners they use', (runners, wanted) => {
    const asked: string[] = [];

    askedChecks(runners, MODEL_RUNNER, namedChecks(asked));

    expect(asked).toEqual(wanted);
  });
});
