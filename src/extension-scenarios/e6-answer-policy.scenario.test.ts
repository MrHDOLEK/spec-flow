import { afterEach, describe, expect, it } from 'vitest';
import type { AnswerPolicy, PermissionMode } from '../core/process-engine/rules/index.ts';
import { ScriptedTerminal } from '../mastra/workflows/actor-script.fixture.ts';
import { fakeFlowRecord } from '../mastra/workflows/flow-record.fixture.ts';
import { newSnapshot } from '../mastra/workflows/run-store.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import type { SpecPlace, SpecTraits } from '../processes/spec-flow/values/index.ts';
import { finishedNotes, type LegacyEngine, legacyEngine, type SpecFlowCopy } from './legacy-engine.fixture.ts';

const readOnlyMode: PermissionMode = {
  name: 'read-only',
  rank: 0,
  launch: 'ask-each',
  userLayerOnly: false,
  narrow: (call, verdict) => (call.kind === 'write' ? { kind: 'refuse', reason: 'the read-only mode writes nothing' } : verdict),
  refusal: () => undefined,
  describe: () => ({ title: 'read-only', lines: ['every write is refused'], parts: [] }),
};

const withReadOnly: SpecFlowCopy = { ...specFlow, permissions: [readOnlyMode, ...specFlow.permissions] };

const unreviewedPolicy: AnswerPolicy<SpecPlace, SpecTraits> = {
  name: 'auto-unreviewed',
  agentAnswersSomewhere: true,
  traits: { reviewsAtEnd: false, opensPullRequest: false },
  agentAnswersAt: () => true,
  answerer: (request, at) => (specFlow.floor(request, at) ? { kind: 'human' } : { kind: 'agent-assumes' }),
  describe: () => ({ title: 'auto-unreviewed', lines: ['agents answer at every step, and the spec closes with no final review'], parts: [] }),
};

const withUnreviewed: SpecFlowCopy = { ...specFlow, answers: [...specFlow.answers, unreviewedPolicy] };

const engines: LegacyEngine[] = [];

afterEach(() => {
  for (const made of engines.splice(0)) made.cleanUp();
});

describe('E6 scenario', () => {
  it('the legacy mode switch walks the copy by rank, from read-only up to the highest mode and back', () => {
    const made = legacyEngine(fakeFlowRecord('ZZ-1'), withReadOnly, newSnapshot('ZZ-1', false), { permissions: { start: 'read-only', highest: 'auto' } });
    engines.push(made);

    const walked = [1, 2, 3].map(() => {
      made.control.switchMode();
      return made.control.permissionMode();
    });

    expect(walked).toEqual(['ask', 'auto', 'read-only']);
  });

  it('a policy defined here keeps the agents answering through qa, its traits close the spec with no final review and no pull request, and the leaving round before close drops auto: true', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'doing', auto: 'true' });
    await finishedNotes(record, ['analyst', 'researcher', 'architect', 'developer']);
    const terminal = new ScriptedTerminal([]);
    const made = legacyEngine(record, withUnreviewed, { ...newSnapshot('ZZ-1', true), autonomy: unreviewedPolicy.name }, { terminal });
    engines.push(made);
    await made.engine.baseline();

    const result = await made.engine.runUntil('postmortem');

    expect(result).toEqual({ status: 'success' });
    expect(made.control.snapshot.auto).toBe(false);
    expect(record.specText()).not.toMatch(/^auto: true$/m);
    expect(terminal.shown).toEqual([]);
    expect(record.acts).not.toContain('pull request');
  });
});
