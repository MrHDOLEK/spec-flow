import { SystemClock } from '#lib/clock';
import type { AgentOperation, EngineResult, ExecutionClaims, ExecutionHost, HumanChannel, KeyedParts, ProgressSink, VersionHistory } from '#engine/api';
import type { ServedExecutions } from '#engine/runtime';
import {
  type DeskParts,
  type DocumentsBackendKind,
  type OpenedRun,
  openedScopes,
  type OpenHooks,
  type RunControl,
  type RunRequest,
  type RunSnapshot,
  type RunSshAgents,
  type RunStore,
  type RunWiring,
  type SliceWorktrees,
  type SpecFacts,
  type SpecRunRecord,
  specRunHost,
} from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { localRunControl, type LocalRunDeps, type LocalRunMachine } from './local-run-machine.ts';
import type { TurnRunners } from './turn-runners.ts';

type ActorProcesses = import('#adapters/coding-agent').ActorProcesses;

export type LocalTracing = import('#adapters/coding-agent').RunObservation['tracingContext'];

export type LocalParts = { processes: ActorProcesses; sshAgents: RunSshAgents };

export type LocalOpenedRun = OpenedRun<LocalRunMachine, LocalTracing>;

export type HostedRuns = ServedExecutions<LocalOpenedRun, LocalParts, EngineResult>;

export const LOCAL_SCOPES = openedScopes<LocalRunMachine, LocalTracing>();

export type LocalSpecParts = LocalParts & { terminal: HumanChannel };

export type LocalWiring = Omit<LocalRunDeps, 'record' | 'store' | 'progress'> & {
  store: RunStore;
  claims: ExecutionClaims<RunSnapshot>;
  notesBackend: DocumentsBackendKind;
  notesFolder: string;
  vaultName: string;
  progress(specId: string): ProgressSink;
  stateFolder: string;
  record(specId: string): Promise<SpecRunRecord>;
  runners: TurnRunners;
  worktrees(facts: SpecFacts, history: VersionHistory): SliceWorktrees;
  specText(facts: SpecFacts): Promise<string>;
  onOpen?(run: LocalOpenedRun): OpenHooks | undefined;
  specParts?(specId: string): LocalSpecParts;
  hostReserved?(hostKey: string): boolean;
  loadKeyedParts?(): Promise<KeyedParts>;
  desk?(control: RunControl<LocalRunMachine>, operations: readonly AgentOperation[]): DeskParts | undefined;
};

export function localRunWiring(wiring: LocalWiring): RunWiring<LocalRunMachine, LocalParts, LocalTracing> {
  const { specParts, onOpen, hostReserved, loadKeyedParts, desk } = wiring;
  return {
    store: wiring.store,
    claims: wiring.claims,
    definition: wiring.definition ?? specFlow,
    notesBackend: wiring.notesBackend,
    notesFolder: wiring.notesFolder,
    vaultName: wiring.vaultName,
    sshAgents: wiring.sshAgents,
    clock: wiring.clock ?? new SystemClock(),
    ownPid: process.pid,
    meter: wiring.meter,
    progress: (specId) => wiring.progress(specId),
    record: (specId) => wiring.record(specId),
    runners: wiring.runners,
    worktrees: (facts, history) => wiring.worktrees(facts, history),
    specText: (facts) => wiring.specText(facts),
    control: (opening) => {
      const served = opening.served ?? { terminal: wiring.terminal, parts: { processes: wiring.processes, sshAgents: wiring.sshAgents } };
      return localRunControl(
        {
          ...wiring,
          record: opening.record,
          progress: opening.progress,
          keyedParts: opening.keyedParts,
          meter: opening.meter,
          terminal: served.terminal,
          processes: served.parts.processes,
          sshAgents: served.parts.sshAgents,
          sshKey: (name) => wiring.sshKey(name),
          hosts: (warn) => wiring.hosts(warn),
        },
        opening.scope,
      );
    },
    ...(specParts === undefined
      ? {}
      : {
          specParts: (specId: string) => {
            const { terminal, processes, sshAgents } = specParts(specId);
            return { terminal, parts: { processes, sshAgents } };
          },
        }),
    ...(onOpen === undefined ? {} : { onOpen: (run: LocalOpenedRun) => onOpen(run) }),
    ...(hostReserved === undefined ? {} : { hostReserved: (hostKey: string) => hostReserved(hostKey) }),
    ...(loadKeyedParts === undefined ? {} : { loadKeyedParts: () => loadKeyedParts() }),
    ...(desk === undefined ? {} : { desk: (control: RunControl<LocalRunMachine>, operations: readonly AgentOperation[]) => desk(control, operations) }),
  };
}

export function localRunHost(wiring: LocalWiring): ExecutionHost<RunRequest, unknown, LocalTracing> {
  return specRunHost(localRunWiring(wiring));
}
