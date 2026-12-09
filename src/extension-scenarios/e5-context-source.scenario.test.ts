import { afterEach, describe, expect, it } from 'vitest';
import { checkedDefinition, type KeyedParts, partKeysOf } from '../core/process-engine/api/index.ts';
import { contextFrom } from '../core/process-engine/dsl/index.ts';
import type { StepContextSource } from '../core/process-engine/io/index.ts';
import { fakeFlowRecord } from '../run-continuity/flow-record.fixture.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { ACTORS, LOOP_BRANCH, loopBranchName, SPEC_KIT } from '../processes/spec-flow/values/index.ts';
import { type LegacyEngine, legacyEngine, type SpecFlowCopy } from '../run-continuity/legacy-engine.fixture.ts';
import { freshSnapshot } from '../run-continuity/run-snapshots.fixture.ts';

const HOUSE_RULES = 'house-rules';
const RULES_TEXT = 'Name every folder by the concept it holds.';
const [analyst] = ACTORS;

function houseRules(carriesPlanText: boolean): StepContextSource {
  return {
    key: HOUSE_RULES,
    traits: { carriesPlanText },
    read: async (_options, place) => [{ title: 'House rules', text: RULES_TEXT, origin: `${place.workingFolder}/RULES.md` }],
    describe: () => ({ title: HOUSE_RULES, lines: ['the house rules of the work place'], parts: [] }),
  };
}

function keyedParts(source: StepContextSource): KeyedParts {
  const archive = { key: SPEC_KIT.archive, after: async () => ({ kind: 'skipped' as const, reason: 'not in this scenario' }), describe: () => ({ title: SPEC_KIT.archive, lines: [], parts: [] }) };
  return { contextSources: { [SPEC_KIT.source]: { ...source, key: SPEC_KIT.source }, [HOUSE_RULES]: source }, postActions: { [SPEC_KIT.archive]: () => archive } };
}

const engines: LegacyEngine[] = [];

afterEach(() => {
  for (const made of engines.splice(0)) made.cleanUp();
});

describe('E5 scenario', () => {
  it("a context source defined here and attached to the analyst of a copy reaches the analyst's work turn", async () => {
    const withRules: SpecFlowCopy = { ...specFlow, contexts: [contextFrom(HOUSE_RULES, {}, { steps: [analyst] })] };
    const record = fakeFlowRecord('ZZ-1', { step: 'analyst', status: 'doing' });
    const made = legacyEngine(record, withRules, freshSnapshot('ZZ-1', false), { keyedParts: keyedParts(houseRules(false)) });
    engines.push(made);
    await made.engine.baseline();

    await made.engine.runUntil('analyst');

    const work = made.launches.filter((step) => step.role === 'actor' && step.step === 'work');
    expect(work.map((step) => step.prompt.includes(RULES_TEXT))).toEqual([true]);
  });

  it('the planner refuses a source that carries plan text on the second opinion of a copy', () => {
    const critique = loopBranchName(analyst, LOOP_BRANCH.critique);
    const onReviewer: SpecFlowCopy = { ...specFlow, contexts: [contextFrom(HOUSE_RULES, {}, { steps: [critique] })] };

    const planned = checkedDefinition(onReviewer, partKeysOf(keyedParts(houseRules(true))));

    expect(planned.kind === 'refused' ? planned.refusals.map((refusal) => refusal.rule) : []).toEqual(['no-plan-text-to-reviewers']);
  });
});
