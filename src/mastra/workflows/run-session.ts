import { z } from 'zod';
import type { ActorOutcome, ActorStep, LaunchRun } from '../../actor-launch/actor-launch.ts';
import type { NotesBackendKind, ProgressSink } from '../../core/process-engine/io/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { RunStep } from '../../flow-order/actor-order.ts';
import type { SliceWorktrees } from './developer-slices.ts';
import type { SpecRunRecord } from '../../processes/spec-flow/operators/index.ts';
import { ARCHIVE_FACT, archivePlaceRefusal, AUTONOMY, CLOSE_SEQUENCE, type SpecFacts, type SpecPlace, type SpecTraits, specIdSchema } from '../../processes/spec-flow/values/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { answerPolicyNamed, checkedDefinition, type KeyedParts, partKeysOf } from '../../core/process-engine/api/index.ts';
import { sequencesAfter } from '../../core/process-engine/reducers/index.ts';
import type { SequenceFacts } from '../../core/process-engine/values/index.ts';
import type { AnswerPolicy } from '../../core/process-engine/rules/index.ts';
import { claimRun, type Claim, refusalText, RUN_OPENING } from './run-claim.ts';
import { ExecutionScope } from '../../core/process-engine/runtime/index.ts';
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
  record(specId: string): Promise<SpecRunRecord>;
  launch(run: LaunchRun, step: ActorStep): Promise<ActorOutcome>;
  worktrees(facts: SpecFacts): SliceWorktrees;
  specText(facts: SpecFacts): Promise<string>;
  onOpen?(run: OpenedRun): OpenHooks | undefined;
  specParts?(specId: string): SpecParts;
  hostReserved?(hostKey: string): boolean;
  loadKeyedParts?(): Promise<KeyedParts>;
};

export const runRequestSchema = z.object({
  specId: specIdSchema,
  kind: z.enum(['start', 'resume']).default('start'),
  auto: z.boolean().optional(),
  autonomy: z.string().optional(),
  acceptLines: z.boolean().optional(),
  answers: z
    .object({
      [ARCHIVE_FACT.chosen]: z.boolean().optional(),
      [ARCHIVE_FACT.place]: z.string().refine((place) => archivePlaceRefusal(place) === undefined, { message: 'the archive place leaves the notes' }).optional(),
    })
    .optional(),
});

export type RunRequest = {
  specId: string;
  kind: 'start' | 'resume';
  auto?: boolean | undefined;
  autonomy?: string | undefined;
  acceptLines?: boolean | undefined;
  answers?: SequenceFacts | undefined;
};

type ClaimedRun = Extract<Claim, { kind: 'claimed' }>;

export type OpenedRun = {
  request: RunRequest;
  hostKey: string | undefined;
  control: RunControl;
  engine: SpecRunEngine;
  release(): Promise<void>;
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

export function unreservedHost(specId: string, hostKey: string | undefined): string {
  return `${specId}: the workflow run ${hostKey ?? 'without an id'} did not start through start-async`;
}

export async function openRun(wiring: RunWiring, request: RunRequest, hostKey?: string): Promise<OpenResult> {
  if (wiring.hostReserved && (hostKey === undefined || !wiring.hostReserved(hostKey))) return { kind: 'refused', message: unreservedHost(request.specId, hostKey) };
  const claim = await claimRun(wiring.store, wiring.stateFolder, request.specId, request.kind);
  if (claim.kind === 'refused') return claim;
  try {
    return await openClaimed(wiring, request, claim, hostKey);
  } catch (error) {
    claim.release();
    throw error;
  }
}

function requestedAuto(request: RunRequest): boolean | undefined {
  if (request.autonomy === AUTONOMY.auto) return true;
  if (request.autonomy === AUTONOMY.noauto) return false;
  return request.autonomy === undefined ? request.auto : undefined;
}

function frontMatterChoice(request: RunRequest, facts: SpecFacts): RunRequest {
  const flagged = request.autonomy !== undefined || request.auto !== undefined;
  return flagged || facts.auto ? request : { ...request, auto: false };
}

function chosenAutonomy(request: RunRequest, facts: SpecFacts): string | undefined {
  if (request.autonomy !== undefined) return request.autonomy;
  if (request.auto !== undefined || facts.autonomy === '') return undefined;
  return facts.autonomy;
}

function namedAutonomy(name: string | undefined): string | undefined {
  return name === AUTONOMY.auto || name === AUTONOMY.noauto ? undefined : name;
}

function agentsAnswer(request: RunRequest, facts: SpecFacts, previous: RunSnapshot | undefined, chosen: AnswerPolicy<SpecPlace, SpecTraits> | undefined): boolean {
  if (chosen !== undefined) return chosen.agentAnswersSomewhere;
  return requestedAuto(request) ?? (request.kind === 'resume' && previous ? previous.auto : facts.auto);
}

async function openClaimed(wiring: RunWiring, asked: RunRequest, claim: ClaimedRun, hostKey: string | undefined): Promise<OpenResult> {
  const refuse = (message: string): OpenResult => {
    claim.release();
    return { kind: 'refused', message };
  };
  const moved = asked.kind === 'resume' && claim.previous ? notesPlaceChange(asked.specId, claim.previous, wiring) : undefined;
  if (moved !== undefined) return refuse(moved);
  const record = await wiring.record(asked.specId);
  const facts = await record.spec();
  const request = frontMatterChoice(asked, facts);
  if (facts.mode !== 'run') return refuse(`${request.specId}: ${SESSION_FLOW} (mode: ${facts.mode || 'session'})`);
  if (request.kind === 'start' && facts.status === 'done') return refuse(`${request.specId} is closed`);
  const notice = request.kind === 'start' ? await record.hookNotice() : '';
  if (notice) return refuse(`${request.specId}: not started: ${notice}`);
  const autonomy = chosenAutonomy(request, facts);
  const definition = wiring.definition ?? specFlow;
  const chosen = autonomy === undefined ? undefined : answerPolicyNamed(definition, autonomy);
  if (chosen?.kind === 'refused') return refuse(`${request.specId}: ${chosen.reason}`);
  const opening = { agentsAnswer: agentsAnswer(request, facts, claim.previous, chosen?.policy), branch: await record.branchFacts() };
  const guarded = RUN_OPENING.admit(claim, definition.guards, opening);
  if (guarded !== undefined) return refuse(refusalText(request.specId, guarded));
  await wiring.sshAgents.stopStale();
  const base: RunSnapshot =
    request.kind === 'start' || !claim.previous ? newSnapshot(request.specId, facts.auto, claim.runId) : { ...claim.previous, pid: process.pid };
  const answered = request.answers === undefined ? {} : { sequences: sequencesAfter(base.sequences, { kind: 'facts-read', sequence: CLOSE_SEQUENCE, facts: request.answers }) };
  const snapshot: RunSnapshot = {
    ...base,
    ...answered,
    autonomy: namedAutonomy(autonomy),
    notesBackend: wiring.notesBackend,
    notesFolder: wiring.notesFolder,
    vaultName: wiring.vaultName,
  };
  const scope = await ExecutionScope.claimed(claim, snapshot, (state) => wiring.store.put(state));
  const keyedParts = await wiring.loadKeyedParts?.();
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
      operators: wiring.operators,
      contextLimit: wiring.contextLimit,
      meter: wiring.meter,
      waitFor: wiring.waitFor,
      rows: wiring.rows,
      accounts: wiring.accounts,
      mastraAgent: wiring.mastraAgent,
      checkModelInput: wiring.checkModelInput,
      permissions: wiring.permissions,
      uid: wiring.uid,
      definition: wiring.definition,
      keyedParts,
    },
    scope,
  );
  const planned = checkedDefinition(definition, partKeysOf(control.keyedParts));
  if (planned.kind === 'refused') for (const refusal of planned.refusals) control.notice(`plan check ${refusal.rule}: ${refusal.reason}`);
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
  const run: OpenedRun = { request, hostKey, control, engine, release: () => scope.close(), hungUp: () => Promise.resolve(), ended: () => {} };
  const hooks = wiring.onOpen?.(run);
  if (hooks) {
    await scope.open(
      () => hooks,
      (opened) => opened.detach(),
    );
  }
  run.hungUp = () => hooks?.hungUp?.() ?? Promise.resolve();
  run.ended = (result) => hooks?.ended?.(result);
  return { kind: 'opened', run };
}

function turnsOn(run: OpenedRun): boolean {
  const { control, request } = run;
  if (control.snapshot.auto) return false;
  const auto = requestedAuto(request);
  if (auto !== undefined) return auto;
  return control.snapshot.autonomy !== undefined && control.agentsAnswerAt(control.snapshot.actor);
}

async function writeAuto(run: OpenedRun): Promise<void> {
  const { control } = run;
  const on = control.snapshot.auto || turnsOn(run);
  const renamed = (await control.record.spec()).autonomy !== (control.snapshot.autonomy ?? '');
  if (on === control.snapshot.auto && !renamed) return;
  await control.own.setAuto(on, control.snapshot.autonomy);
  control.apply({ kind: 'fields-set', fields: { auto: on } });
  await control.save();
}

async function applyAuto(run: OpenedRun): Promise<EngineResult | undefined> {
  if (requestedAuto(run.request) === false && run.control.snapshot.auto) return run.engine.leaveAuto();
  await writeAuto(run);
  return undefined;
}

export async function beginRun(run: OpenedRun): Promise<EngineResult | undefined> {
  if (run.request.kind === 'resume') {
    const leavingAuto = requestedAuto(run.request) === false && run.control.snapshot.auto;
    if (!leavingAuto) await writeAuto(run);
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
  if (status && !run.control.hangingUp()) run.control.apply({ kind: 'fields-set', fields: { status } });
  try {
    await run.control.save();
    await run.control.processes.endAll();
    await run.control.sshAgents.stopAll();
    run.control.policy.removeTmp(run.control.specId);
  } finally {
    await run.hungUp();
    run.ended(result);
    await run.release();
  }
  return result;
}
