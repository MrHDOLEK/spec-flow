import { afterEach, describe, expect, it } from 'vitest';
import type { AnswerPolicy, PermissionMode } from '../core/process-engine/rules/index.ts';
import { fakeFlowRecord } from '../run-continuity/flow-record.fixture.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { ACTORS, type SpecPlace, type SpecTraits } from '../processes/spec-flow/values/index.ts';
import { beforeCall, finishedNotes, type LegacyEngine, legacyEngine, type SpecFlowCopy } from '../run-continuity/legacy-engine.fixture.ts';
import { freshSnapshot } from '../run-continuity/run-snapshots.fixture.ts';

const noShellMode: PermissionMode = {
  name: 'no-shell',
  rank: 4,
  launch: 'ask-each',
  userLayerOnly: false,
  narrow: (call, verdict) => (call.kind === 'shell' ? { kind: 'refuse', reason: 'the no-shell mode runs no command' } : verdict),
  refusal: () => undefined,
  describe: () => ({ title: 'no-shell', lines: ['every shell call is refused'], parts: [] }),
};

const FIRST_HUMAN_STEP = ACTORS.indexOf('researcher');

const untilResearcherPolicy: AnswerPolicy<SpecPlace, SpecTraits> = {
  name: 'auto-until-researcher',
  agentAnswersSomewhere: true,
  traits: { reviewsAtEnd: false, opensPullRequest: false },
  agentAnswersAt: (at) => at.stepIndex >= 0 && at.stepIndex < FIRST_HUMAN_STEP,
  answerer: (request, at) => (at.stepIndex >= 0 && at.stepIndex < FIRST_HUMAN_STEP && !specFlow.floor(request, at) ? { kind: 'agent-assumes' } : { kind: 'human' }),
  describe: () => ({ title: 'auto-until-researcher', lines: ['agents answer before the researcher'], parts: [] }),
};

const withFourth: SpecFlowCopy = { ...specFlow, permissions: [...specFlow.permissions, noShellMode], answers: [...specFlow.answers, untilResearcherPolicy] };

const engines: LegacyEngine[] = [];

afterEach(() => {
  for (const made of engines.splice(0)) made.cleanUp();
});

describe('fourth permission mode', () => {
  it('a fourth mode defined here gives its verdict through the legacy call decision', async () => {
    const underAsk = await beforeCall(withFourth, 'ask').decide('Bash', { command: 'ls' });
    const underNoShell = await beforeCall(withFourth, noShellMode.name).decide('Bash', { command: 'ls' });

    expect(underAsk).toMatchObject({ hookSpecificOutput: { permissionDecision: 'allow' } });
    expect(underNoShell).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'The engine refused this call: the no-shell mode runs no command.' } });
  });

  it('a fourth answer policy defined here turns agent answers off at the legacy actor entry', async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'researcher', status: 'doing', auto: 'true' });
    await finishedNotes(record, ['analyst']);
    const made = legacyEngine(record, withFourth, { ...freshSnapshot('ZZ-1', true), autonomy: untilResearcherPolicy.name });
    engines.push(made);
    await made.engine.baseline();

    const result = await made.engine.runUntil('researcher');

    expect(result).toEqual({ status: 'continue' });
    expect(made.control.snapshot.auto).toBe(false);
    expect(record.specText()).toMatch(/^autonomy: auto-until-researcher$/m);
    expect(record.specText()).not.toMatch(/^auto: true$/m);
  });
});
