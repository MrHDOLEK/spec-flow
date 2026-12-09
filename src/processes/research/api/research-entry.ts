import { type AgentOperation, claimExecution, executionClaims, executionStoreOf, type ProcessDefinition, type ProcessEntry, type ProcessEntryParts } from '#engine/api';
import type { RunnerVerdict } from '#engine/io';
import type { PlanNode } from '#engine/planning';
import { ExecutionScope } from '#engine/runtime';
import type { EngineResult, RowStatus, SettingsShape } from '#engine/values';
import { researchAskMode } from '../rules/index.ts';
import { type LaunchHold, type ResearchHostParts, type ResearchLaunch, ResearchSteps, researchHost } from '../operators/index.ts';
import { newResearch, openingRefusalText, RESEARCH_LOCK_POLICY, type ResearchExecution, researchIdOf, researchKeyOf } from '../values/index.ts';
import { researchOperations } from './research-operations.ts';

export type ResearchDefinition = Pick<ProcessDefinition<unknown, unknown, SettingsShape, ResearchExecution>, 'name' | 'state' | 'subjectForm' | 'rules' | 'permissions' | 'steps'>;

export type ResearchTurnLaunch = { readonly step: string; readonly runner: string; readonly operations: readonly AgentOperation[] };

export type ResearchRunners = {
  check(): Promise<RunnerVerdict>;
  launch(turn: ResearchTurnLaunch): ResearchLaunch;
  held(): LaunchHold | undefined;
};

export type ResearchParts = {
  readonly definition: ResearchDefinition;
  readonly runners: ResearchRunners;
  readonly cwd: string;
  readonly alive: (pid: number) => boolean;
};

const RESUMABLE: readonly RowStatus[] = ['suspended', 'interrupted'];

function stepRunners(nodes: readonly PlanNode[]): ReadonlyMap<string, string> {
  return new Map(
    nodes.flatMap((node): (readonly [string, string])[] => {
      if (node.kind === 'routed-steps') return [...stepRunners(node.steps)];
      if (node.kind === 'agent-step' || node.kind === 'second-opinion') return [[node.name, node.runner]];
      return [];
    }),
  );
}

function rowStatusOf(result: EngineResult): RowStatus {
  if (result.status === 'success') return 'success';
  if (result.status === 'suspended' || result.status === 'continue') return 'suspended';
  return 'failed';
}

function refused(message: string): EngineResult {
  return { status: 'refused', message };
}

function researchSteps(parts: ResearchParts, entry: ProcessEntryParts, scope: ExecutionScope<ResearchExecution>): ResearchSteps {
  const { definition, runners } = parts;
  const mode = definition.permissions[0] ?? researchAskMode;
  const hostParts: ResearchHostParts = { record: scope, rules: definition.rules, mode, cwd: parts.cwd, human: entry.human, signal: entry.signal };
  const runnerOf = stepRunners(definition.steps);
  return new ResearchSteps({
    record: scope,
    cwd: parts.cwd,
    launchLevel: mode.launch,
    steps: [...runnerOf.keys()],
    host: (step) => researchHost(hostParts, step),
    held: () => runners.held(),
    launch: (step) => runners.launch({ step, runner: runnerOf.get(step) ?? step, operations: researchOperations(scope, researchHost(hostParts, step)) }),
  });
}

export function researchEntry(parts: ResearchParts): ProcessEntry {
  return async (subject, entry) => {
    const { definition } = parts;
    if (!definition.subjectForm.holds(subject)) return refused(definition.subjectForm.refusal(subject));
    const verdict = await parts.runners.check();
    if (verdict.kind === 'refused') return refused(verdict.message);
    const store = executionStoreOf(definition, entry.stores);
    const claims = executionClaims<ResearchExecution>({
      fields: (row) => row,
      registry: entry.registry,
      locks: entry.locks,
      policy: RESEARCH_LOCK_POLICY,
      ownPid: entry.ownPid,
      alive: parts.alive,
      lockFolder: entry.stateFolder,
      newId: (key) => researchIdOf(key, entry.clock.now(), entry.ownPid),
    });
    const key = researchKeyOf(subject);
    const seen = await store.latest(key);
    const kind = seen !== undefined && RESUMABLE.includes(claims.opening.statusOf(seen)) ? 'resume' : 'start';
    const claim = await claimExecution(claims, store, key, kind);
    if (claim.kind === 'refused') return refused(openingRefusalText(key, claim.refusal));
    const resumed: ResearchExecution | undefined = kind === 'resume' && claim.previous !== undefined ? { ...claim.previous, status: 'running', pid: entry.ownPid } : undefined;
    const scope = await ExecutionScope.claimed(claim, resumed ?? newResearch(claim.id, key, subject, entry.ownPid), (row) => store.save(row));
    try {
      await scope.save();
      const result = await researchSteps(parts, entry, scope).steps(entry.signal);
      scope.apply({ kind: 'fields-set', fields: { status: rowStatusOf(result) } });
      await scope.save();
      return result;
    } finally {
      await scope.close();
    }
  };
}
