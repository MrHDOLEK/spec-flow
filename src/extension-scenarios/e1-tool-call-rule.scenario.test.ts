import { describe, expect, it } from 'vitest';
import type { ToolCallRule } from '../core/process-engine/rules/index.ts';
import type { CallFacts } from '../core/process-engine/values/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { beforeCall, type SpecFlowCopy } from '../run-continuity/legacy-engine.fixture.ts';

const PUBLISH = /\bnpm\s+publish\b/;

const noPublish: ToolCallRule<CallFacts> = {
  name: 'no-publish',
  judge: (call) => (call.kind === 'shell' && PUBLISH.test(String(call.input.command)) ? { kind: 'refuse', reason: 'no package publish' } : undefined),
  describe: () => ({ title: 'no-publish', lines: ['a shell call never publishes a package'], parts: [] }),
};

const withRule: SpecFlowCopy = { ...specFlow, rules: [...specFlow.rules, noPublish] };

describe('E1 scenario', () => {
  it('a rule defined here and added to a copy of the definition refuses a publish that boundary leaves to the runner', async () => {
    const plain = beforeCall(specFlow, 'boundary');
    const ruled = beforeCall(withRule, 'boundary');

    const left = await plain.decide('Bash', { command: 'npm publish' });
    const refused = await ruled.decide('Bash', { command: 'npm publish' });

    expect(left).toEqual({});
    expect(refused).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'The engine refused this call: no package publish.' } });
    expect(ruled.run.lines).toEqual(['developer: run refused: Bash: no package publish']);
  });
});
