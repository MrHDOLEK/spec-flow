import { describe, expect, it } from 'vitest';
import { checkedDefinition, claimExecution, ExecutionRegistry, executionClaims, executionStoreOf, physicalPlan } from '#engine/api';
import { agentStep, processNamed, routedSteps, secondOpinion, task } from '#engine/dsl';
import type { AgentRunner } from '#engine/io';
import { RecordingTurnHost, ScriptedRunner } from '#engine/io/agent-runner.fixture.ts';
import { AgentTurn, type BranchEnd, ONWARD, RoutedSteps, SecondOpinion, TaskStep, type TaskWork, TURN_DONE } from '#engine/operators';
import type { PlanNode } from '#engine/planning';
import { ExecutionScope } from '#engine/runtime';
import type { ExecutionStoreFactory, StateCodec } from '#engine/storage';
import { MemoryExecutionStores } from '#engine/storage/execution-store.fixture.ts';
import type { AgentProfile, EngineResult, RowStatus, TurnEnd } from '#engine/values';
import type { LockPolicy, Locks } from '#lib/folder-lock';

type Draft = {
  readonly id: string;
  readonly key: string;
  readonly status: RowStatus;
  readonly pid: number;
  readonly taken: readonly string[];
  readonly verdict: string;
};

const DRAFT_TABLE = 'draft_snapshots';
const SPELL_CHECK = 'spell-check';
const OWN_PID = 4242;
const SUBJECT = 'D-1';
const LOCK_POLICY = { busy: (name: string) => new Error(name) } as unknown as LockPolicy;
const SUCCESS: EngineResult = { status: 'success' };

const draftCodec: StateCodec<Draft> = {
  encode: (draft) => ({ id: draft.id, key: draft.key, status: draft.status, pid: draft.pid, data: JSON.stringify(draft) }),
  decode: (data) => JSON.parse(data) as Draft,
};

const drafting = processNamed<undefined, undefined>('drafting')
  .state({ table: DRAFT_TABLE, codec: draftCodec })
  .step(
    routedSteps('drafting', [
      agentStep('writer', { brief: 'writer', runner: 'writer' }),
      task('spelling', SPELL_CHECK),
      secondOpinion('proofreading', { of: 'writer', runner: 'proofreader' }),
    ]),
  )
  .compose();

class OpenLocks implements Locks {
  tryTake(): boolean {
    return true;
  }

  release(): void {}

  hold<T>(_name: string, _policy: LockPolicy, _token: string, held: () => Promise<T>): Promise<T> {
    return held();
  }
}

type DraftParts = {
  readonly stores: ExecutionStoreFactory;
  readonly runners: Readonly<Record<string, AgentRunner>>;
  readonly works: Readonly<Record<string, TaskWork<BranchEnd<EngineResult>>>>;
};

async function draftExecution(parts: DraftParts): Promise<EngineResult> {
  const store = executionStoreOf(drafting, parts.stores);
  const claims = executionClaims<Draft>({ fields: (draft) => draft, registry: new ExecutionRegistry(), locks: new OpenLocks(), policy: LOCK_POLICY, ownPid: OWN_PID, alive: () => false, lockFolder: '/state', newId: (key) => `${key}-1` });
  const claim = await claimExecution(claims, store, SUBJECT, 'start');
  if (claim.kind === 'refused') throw new Error(`the draft was refused its claim: ${claim.refusal.kind}`);
  const opened: Draft = { id: claim.id, key: SUBJECT, status: 'running', pid: OWN_PID, taken: [], verdict: '' };
  const scope = await ExecutionScope.claimed(claim, opened, (draft) => store.save(draft));
  const nodes = drafting.steps.flatMap((node) => (node.kind === 'routed-steps' ? node.steps : [node]));
  const order = physicalPlan(drafting).map((step) => step.id);
  const turns = new AgentTurn<string>({
    opening: async (runner) => runner,
    runner: (runner) => parts.runners[runner] ?? new ScriptedRunner({ kind: 'breaks' }),
    request: (runner) => ({ step: runner, cwd: '/drafts', prompt: SUBJECT, profile: {} as AgentProfile, launch: 'judged', skills: [], start: 'fresh' }),
    host: () => new RecordingTurnHost(),
    away: async () => {},
    withdrawn: async () => {},
    closing: async () => {},
    following: async () => TURN_DONE,
  });
  const takeNode = async (node: PlanNode): Promise<BranchEnd<EngineResult>> => {
    if (node.kind === 'agent-step') {
      await turns.take(node.runner, new AbortController().signal);
      return ONWARD;
    }
    if (node.kind === 'task') return new TaskStep<BranchEnd<EngineResult>>([parts.works[node.work] ?? { run: async () => ONWARD }], ONWARD).run();
    if (node.kind !== 'second-opinion') return { kind: 'ended', end: { status: 'failed', reason: `no ${node.kind} in this scenario` } };
    return new SecondOpinion<TurnEnd, BranchEnd<EngineResult>>({
      due: async () => ONWARD,
      asked: () => turns.take(node.runner, new AbortController().signal),
      findings: (end) => (end.kind === 'ended' ? end.text : undefined),
      keep: async (findings) => {
        scope.apply({ kind: 'fields-set', fields: { verdict: findings } });
        return ONWARD;
      },
      unheard: async () => ({ kind: 'ended', end: { status: 'failed', reason: 'the proofreader was silent' } }),
    }).opinion();
  };
  try {
    const result = await new RoutedSteps<PlanNode, EngineResult>({
      held: async () => ONWARD,
      route: async () => {
        const next = nodes.find((node) => order.includes(node.name) && !scope.state.taken.includes(node.name));
        return next === undefined ? { kind: 'ended' } : { kind: 'step', step: next };
      },
      within: () => true,
      take: async (node) => {
        const taken = await takeNode(node);
        scope.apply({ kind: 'element-added', field: 'taken', element: node.name });
        await scope.save();
        return taken;
      },
      ended: () => SUCCESS,
      beyond: () => ({ status: 'failed', reason: 'beyond the bound' }),
    }).steps();
    scope.apply({ kind: 'fields-set', fields: { status: 'success' } });
    await scope.save();
    return result;
  } finally {
    await scope.close();
  }
}

describe('E7 scenario', () => {
  it('a new process defined here passes the planner and runs on the engine from claim to end, with its turns, task and second opinion, into its own table', async () => {
    const writer = new ScriptedRunner({ kind: 'answers', text: 'a first draft' });
    const proofreader = new ScriptedRunner({ kind: 'answers', text: 'two commas are missing' });
    const checked: string[] = [];
    const stores = new MemoryExecutionStores();
    const spelling: TaskWork<BranchEnd<EngineResult>> = {
      run: async () => {
        checked.push(SUBJECT);
        return ONWARD;
      },
    };

    const planned = checkedDefinition(drafting, { context: {}, actions: [] });
    const result = await draftExecution({ stores, runners: { writer, proofreader }, works: { [SPELL_CHECK]: spelling } });

    expect({
      planned: planned.kind,
      result,
      turns: [writer.spanParents.length, proofreader.spanParents.length],
      checked,
      rows: await stores.open(DRAFT_TABLE, draftCodec).every(),
    }).toEqual({
      planned: 'checked',
      result: SUCCESS,
      turns: [1, 1],
      checked: [SUBJECT],
      rows: [{ id: 'D-1-1', key: SUBJECT, status: 'success', pid: OWN_PID, taken: ['writer', 'spelling', 'proofreading'], verdict: 'two commas are missing' }],
    });
  });
});
