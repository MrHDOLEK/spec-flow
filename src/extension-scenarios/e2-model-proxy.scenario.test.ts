import { describe, expect, it } from 'vitest';
import { checkedDefinition, type PartKeys } from '../core/process-engine/api/index.ts';
import type { AgentRunner, RunnerAbilities, TurnHost, TurnRequest } from '../core/process-engine/io/index.ts';
import { AgentTurn, ONWARD, SecondOpinion, TURN_DONE } from '../core/process-engine/operators/index.ts';
import type { PlanNode } from '../core/process-engine/planning/index.ts';
import type { AgentProfile, TurnEnd } from '../core/process-engine/values/index.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { ACTORS, LOOP_BRANCH, loopBranchName, SPEC_KIT } from '../processes/spec-flow/values/index.ts';
import type { SpecFlowCopy } from '../run-continuity/legacy-engine.fixture.ts';

const OTHER_MODEL = 'other-model';
const WORK_TEXT = 'The store keeps one row per run.';
const KEYS: PartKeys = { context: { [SPEC_KIT.source]: { carriesPlanText: true } }, actions: [SPEC_KIT.archive] };
const PROXY_ABILITIES: RunnerAbilities = { holdsEndUntilRecorded: false, rewritesToolInput: false, resumesSessions: false, writesFiles: false, judgesCalls: false, loadsSkills: false };
const [analyst] = ACTORS;
const critique = loopBranchName(analyst, LOOP_BRANCH.critique);

type OtherModel = (question: string) => Promise<string>;

function verifyingProxy(otherModel: OtherModel): AgentRunner {
  return {
    abilities: PROXY_ABILITIES,
    start: async (request: TurnRequest, host: TurnHost): Promise<TurnEnd> => {
      host.sessionStarted(OTHER_MODEL);
      return { kind: 'ended', session: OTHER_MODEL, text: await otherModel(`Verify this output: ${request.prompt}`) };
    },
  };
}

function unusedRunner(started: string[]): AgentRunner {
  return {
    abilities: PROXY_ABILITIES,
    start: async (request: TurnRequest): Promise<TurnEnd> => {
      started.push(request.step);
      return { kind: 'failed', session: '', reason: 'this scenario runs no other runner' };
    },
  };
}

function onOtherModel(node: PlanNode): PlanNode {
  if (node.kind === 'second-opinion' && node.name === critique) return { ...node, runner: OTHER_MODEL };
  if (node.kind === 'routed-steps') return { ...node, steps: node.steps.map(onOtherModel) };
  if (node.kind === 'decided-loop' || node.kind === 'parallel-steps') return { ...node, branches: node.branches.map(onOtherModel) };
  return node;
}

function runnerKeyOf(nodes: readonly PlanNode[]): string | undefined {
  for (const node of nodes) {
    if (node.kind === 'second-opinion' && node.name === critique) return node.runner;
    const children = node.kind === 'routed-steps' ? node.steps : node.kind === 'decided-loop' || node.kind === 'parallel-steps' ? node.branches : [];
    const found = runnerKeyOf(children);
    if (found !== undefined) return found;
  }
  return undefined;
}

const QUIET_HOST: TurnHost = {
  sessionStarted: () => {},
  appendClaimed: async () => {},
  askHuman: async () => ({ kind: 'answered', answers: [] }),
  decideCall: async () => ({ kind: 'pass' }),
  stopRequested: async () => '',
  handOff: async () => '',
};

describe('E2 scenario', () => {
  it('a model proxy defined here runs the second opinion of a copy, and the verdict of the other model becomes its findings', async () => {
    const started: string[] = [];
    const kept: string[] = [];
    const runners: Readonly<Record<string, AgentRunner>> = { [OTHER_MODEL]: verifyingProxy(async (question) => `one finding on: ${question}`) };
    const onProxy: SpecFlowCopy = { ...specFlow, steps: specFlow.steps.map(onOtherModel) };
    const planned = checkedDefinition(onProxy, KEYS);
    if (planned.kind === 'refused') throw new Error(planned.refusals.map((refusal) => refusal.reason).join('; '));
    const key = runnerKeyOf(planned.plan.parts.steps) ?? '';
    const turns = new AgentTurn<string>({
      opening: async (turn) => turn,
      runner: () => runners[key] ?? unusedRunner(started),
      request: (turn) => ({ step: critique, cwd: '/work', prompt: turn, profile: {} as AgentProfile, launch: 'judged', skills: [], start: 'fresh' }),
      host: () => QUIET_HOST,
      away: async () => {},
      withdrawn: async () => {},
      closing: async () => {},
      following: async () => TURN_DONE,
    });

    await new SecondOpinion<TurnEnd, void>({
      due: async () => ONWARD,
      asked: () => turns.take(WORK_TEXT, new AbortController().signal),
      findings: (end) => (end.kind === 'ended' ? end.text : undefined),
      keep: async (findings) => {
        kept.push(findings);
      },
      unheard: async () => {},
    }).opinion();

    expect({ key, kept, started }).toEqual({ key: OTHER_MODEL, kept: [`one finding on: Verify this output: ${WORK_TEXT}`], started: [] });
  });
});
