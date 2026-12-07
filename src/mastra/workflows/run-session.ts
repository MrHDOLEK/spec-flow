import type { ActorOutcome, ActorStep, LaunchRun } from '../../actor-launch/actor-launch.ts';
import type { NotesBackendKind } from '../../flow-contracts/notes-backend.ts';
import type { ProgressSink } from '../../flow-contracts/progress-events.ts';
import type { Redactor } from '../../flow-contracts/secret-redactor.ts';
import type { RunStep } from '../../flow-order/actor-order.ts';
import type { SliceWorktrees } from './developer-slices.ts';
import type { FlowRecord, SpecFacts } from '../../flow-contracts/flow-record.ts';
import { claimRun, type Claim } from './run-claim.ts';
import { RunControl, type RunControlDeps } from './run-control.ts';
import { SpecRunEngine, type EngineResult } from './run-engine.ts';
import { newSnapshot, type RunSnapshot, type RunStatus, type RunStore } from './run-store.ts';

export type SpecParts = Pick<RunControlDeps, 'terminal' | 'processes' | 'sshAgents'>;

export type RunWiring = Omit<RunControlDeps, 'record' | 'store' | 'progress'> & {
  store: RunStore;
  notesBackend: NotesBackendKind;
  notesFolder: string;
  vaultName: string;
  progress(specId: string): ProgressSink;
  stateFolder: string;
  record(specId: string): Promise<FlowRecord>;
  launch(run: LaunchRun, step: ActorStep): Promise<ActorOutcome>;
  worktrees(facts: SpecFacts): SliceWorktrees;
  specText(facts: SpecFacts): Promise<string>;
  onOpen?(run: OpenedRun): OpenHooks | undefined;
  specParts?(specId: string): SpecParts;
};

export type RunRequest = {
  specId: string;
  kind: 'start' | 'resume';
  auto?: boolean | undefined;
  acceptLines?: boolean | undefined;
};

type ClaimedRun = Extract<Claim, { kind: 'claimed' }>;

export type OpenedRun = {
  request: RunRequest;
  control: RunControl;
  engine: SpecRunEngine;
  release(): void;
  hungUp(): Promise<void>;
  ended(result: EngineResult): void;
};

export type OpenHooks = { detach(): void; hungUp?(): Promise<void>; ended?(result: EngineResult): void };

export const HUNG_UP = 'the run hung up';

const HUNG_UP_LAUNCH: ActorOutcome = { kind: 'failed', sessionId: '', reason: HUNG_UP };

export type OpenResult = { kind: 'opened'; run: OpenedRun } | { kind: 'refused'; message: string };

export const SESSION_FLOW = 'this spec runs in the session flow';

export function backendChanged(specId: string, suspendedOn: NotesBackendKind, now: NotesBackendKind): string {
  return `${specId}: the run was suspended on the ${suspendedOn} notes backend, and notes.backend is now ${now}. Set it back with spec-run config set notes.backend ${suspendedOn}`;
}

export type RunNotesPlace = Pick<RunWiring, 'notesBackend' | 'notesFolder' | 'vaultName'>;

export function notesPlaceChange(specId: string, suspended: RunSnapshot, now: RunNotesPlace): string | undefined {
  if (suspended.notesBackend !== undefined && suspended.notesBackend !== now.notesBackend) return backendChanged(specId, suspended.notesBackend, now.notesBackend);
  if (suspended.notesFolder !== undefined && suspended.notesFolder !== now.notesFolder) {
    return `${specId}: the run was suspended with its notes in ${suspended.notesFolder}, and they are now in ${now.notesFolder}. Set notes.folder or SPEC_VAULT_DIR back`;
  }
  if (suspended.vaultName !== undefined && suspended.vaultName !== now.vaultName) {
    return `${specId}: the run was suspended on the vault ${suspended.vaultName}, and the vault is now ${now.vaultName}. Set SPEC_VAULT or notes.vault back`;
  }
  return undefined;
}

export async function openRun(wiring: RunWiring, request: RunRequest): Promise<OpenResult> {
  const claim = await claimRun(wiring.store, wiring.stateFolder, request.specId, request.kind);
  if (claim.kind === 'refused') return claim;
  try {
    return await openClaimed(wiring, request, claim);
  } catch (error) {
    claim.release();
    throw error;
  }
}

async function openClaimed(wiring: RunWiring, request: RunRequest, claim: ClaimedRun): Promise<OpenResult> {
  const refuse = (message: string): OpenResult => {
    claim.release();
    return { kind: 'refused', message };
  };
  const moved = request.kind === 'resume' && claim.previous ? notesPlaceChange(request.specId, claim.previous, wiring) : undefined;
  if (moved !== undefined) return refuse(moved);
  const record = await wiring.record(request.specId);
  const facts = await record.spec();
  if (facts.mode !== 'run') return refuse(`${request.specId}: ${SESSION_FLOW} (mode: ${facts.mode || 'session'})`);
  if (request.kind === 'start' && facts.status === 'done') return refuse(`${request.specId} is closed`);
  const notice = request.kind === 'start' ? await record.hookNotice() : '';
  if (notice) return refuse(`${request.specId}: not started: ${notice}`);
  await wiring.sshAgents.stopStale();
  const snapshot =
    request.kind === 'start' || !claim.previous ? newSnapshot(request.specId, facts.auto, claim.runId) : { ...claim.previous, pid: process.pid };
  snapshot.notesBackend = wiring.notesBackend;
  snapshot.notesFolder = wiring.notesFolder;
  snapshot.vaultName = wiring.vaultName;
  const parts: SpecParts = wiring.specParts?.(request.specId) ?? wiring;
  const control = new RunControl(
    {
      record,
      store: wiring.store,
      terminal: parts.terminal,
      processes: parts.processes,
      launchLog: wiring.launchLog,
      env: wiring.env,
      claudePath: wiring.claudePath,
      actorServer: wiring.actorServer,
      permissionMinutes: wiring.permissionMinutes,
      stallMinutes: wiring.stallMinutes,
      taskMinutes: wiring.taskMinutes,
      today: wiring.today,
      progress: wiring.progress(request.specId),
      hosts: wiring.hosts,
      languages: wiring.languages,
      sshAgents: parts.sshAgents,
      sshKey: (name) => wiring.sshKey(name),
      policy: wiring.policy,
      redactor: wiring.redactor,
      now: wiring.now,
      contextLimit: wiring.contextLimit,
      meter: wiring.meter,
      waitFor: wiring.waitFor,
      rows: wiring.rows,
      accounts: wiring.accounts,
      mastraAgent: wiring.mastraAgent,
      checkModelInput: wiring.checkModelInput,
      permissions: wiring.permissions,
      uid: wiring.uid,
    },
    snapshot,
  );
  const engine = new SpecRunEngine({
    control,
    launch: (run, step) => (control.hangingUp() ? Promise.resolve(HUNG_UP_LAUNCH) : wiring.launch(run, step)),
    worktrees: wiring.worktrees(facts),
    specText: () => wiring.specText(facts),
  });
  if (request.kind === 'start') {
    await engine.baseline();
  } else {
    await control.save();
  }
  const run: OpenedRun = { request, control, engine, release: claim.release, hungUp: () => Promise.resolve(), ended: () => {} };
  const hooks = wiring.onOpen?.(run);
  run.release = () => {
    hooks?.detach();
    claim.release();
  };
  run.hungUp = () => hooks?.hungUp?.() ?? Promise.resolve();
  run.ended = (result) => hooks?.ended?.(result);
  return { kind: 'opened', run };
}

async function applyAuto(run: OpenedRun): Promise<EngineResult | undefined> {
  const { control, engine, request } = run;
  if (request.auto === true && !control.snapshot.auto) {
    await control.own.setAuto(true);
    control.snapshot.auto = true;
    await control.save();
  }
  if (request.auto === false && control.snapshot.auto) return engine.leaveAuto();
  return undefined;
}

export async function beginRun(run: OpenedRun): Promise<EngineResult | undefined> {
  if (run.request.kind === 'resume') {
    const leavingAuto = run.request.auto === false && run.control.snapshot.auto;
    const resumed = await run.engine.resume(run.request.acceptLines === true, { leavingAuto });
    if (resumed) return resumed;
  }
  return applyAuto(run);
}

export async function driveRun(run: OpenedRun, last: RunStep): Promise<EngineResult> {
  if (run.control.hangingUp()) return { status: 'failed', reason: HUNG_UP };
  return run.engine.runUntil(last);
}

const FINAL_STATUS: Record<EngineResult['status'], RunStatus | undefined> = {
  success: 'success',
  suspended: 'suspended',
  failed: 'failed',
  refused: undefined,
  continue: undefined,
};

function redactedResult(result: EngineResult, redactor: Redactor): EngineResult {
  if (result.status === 'suspended') {
    return { ...result, detail: redactor.redact(result.detail), ...(result.message === undefined ? {} : { message: redactor.redact(result.message) }) };
  }
  if (result.status === 'failed') return { ...result, reason: redactor.redact(result.reason) };
  if (result.status === 'refused') return { ...result, message: redactor.redact(result.message) };
  return { ...result };
}

export async function endRun(run: OpenedRun, ended: EngineResult): Promise<EngineResult> {
  const result = redactedResult(ended, run.control.redactor);
  const status = FINAL_STATUS[result.status];
  if (status && !run.control.hangingUp()) run.control.snapshot.status = status;
  try {
    await run.control.save();
    await run.control.processes.endAll();
    await run.control.sshAgents.stopAll();
    run.control.policy.removeTmp(run.control.specId);
  } finally {
    await run.hungUp();
    run.ended(result);
    run.release();
  }
  return result;
}
