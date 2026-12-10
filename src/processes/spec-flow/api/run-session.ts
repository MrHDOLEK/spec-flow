import type { Clock } from '#lib/clock';
import type { Redactor } from '#lib/secret-redaction';
import { errorText } from '#lib/error-text';
import type { HumanChannel, KeyedParts, MeterSink, ProgressSink, VersionHistory } from '#engine/io';
import { type AgentOperation, answerPolicyNamed, checkedDefinition, claimExecution, type ExecutionClaims, type ExecutionHost, type HostedBranchEnd, type HostedExecution, partKeysOf, type ProcessDefinition } from '#engine/api';
import { sequencesAfter } from '#engine/reducers';
import type { DocumentsBackendKind, EngineResult, RowStatus } from '#engine/values';
import type { AnswerPolicy } from '#engine/rules';
import { type ClaimedOpening, ExecutionScope, hangupHandler, type HostedScopes, type StoredRow } from '#engine/runtime';
import {
  type ActorOutcome,
  AUTONOMY,
  CLOSE_SEQUENCE,
  deskNotOpenedText,
  HUNG_UP,
  isRunStep,
  newSnapshot,
  notAStepText,
  refusalText,
  RUN_MODE,
  type RunSnapshot,
  type RunStep,
  sessionFlowRefusal,
  type SpecFacts,
  type SpecPlace,
  type SpecTraits,
  unreservedHost,
  WORKFLOW_ENDED,
} from '../values/index.ts';
import { type DeskParts, outcomeRunner, type RunMachine, type RunSshAgents, type SliceWorktrees, type TurnRunners } from '../io/index.ts';
import { OwnerDesk, type RunControl, type SliceRun, SpecRunEngine, type SpecRunRecord } from '../operators/index.ts';
import type { RunStore } from '../storage/index.ts';
import { notesPlaceChange, type RunRequest } from './run-request.ts';
import { runHangupSteps } from './run-hangup-steps.ts';
import { deskTools } from './desk-tools.ts';

export type ServedPlace<Parts> = { readonly terminal: HumanChannel; readonly parts: Parts };

export type ControlOpening<Parts> = {
  readonly record: SpecRunRecord;
  readonly scope: ExecutionScope<RunSnapshot>;
  readonly progress: ProgressSink;
  readonly keyedParts: KeyedParts | undefined;
  readonly served: ServedPlace<Parts> | undefined;
  readonly meter: MeterSink | undefined;
};

export type RunWiring<Machine extends RunMachine, Parts, Tracing> = {
  store: RunStore;
  claims: ExecutionClaims<RunSnapshot>;
  definition: ProcessDefinition<SpecPlace, SpecTraits>;
  notesBackend: DocumentsBackendKind;
  notesFolder: string;
  vaultName: string;
  sshAgents: RunSshAgents;
  clock: Clock;
  ownPid: number;
  meter?: MeterSink | undefined;
  progress(specId: string): ProgressSink;
  record(specId: string): Promise<SpecRunRecord>;
  runners: TurnRunners<Machine, Tracing>;
  worktrees(facts: SpecFacts, history: VersionHistory): SliceWorktrees;
  specText(facts: SpecFacts): Promise<string>;
  control(opening: ControlOpening<Parts>): RunControl<Machine>;
  onOpen?(run: OpenedRun<Machine, Tracing>): OpenHooks | undefined;
  specParts?(specId: string): ServedPlace<Parts>;
  hostReserved?(hostKey: string): boolean;
  loadKeyedParts?(): Promise<KeyedParts>;
  desk?(control: RunControl<Machine>, operations: readonly AgentOperation[]): DeskParts | undefined;
};

type ClaimedRun = ClaimedOpening<RunSnapshot>;

export type OpenedRun<Machine extends RunMachine, Tracing> = {
  request: RunRequest;
  hostKey: string | undefined;
  control: RunControl<Machine>;
  engine: SpecRunEngine<Machine, Tracing>;
  release(): Promise<void>;
  hungUp(): Promise<void>;
  ended(result: EngineResult): void;
};

export type OpenHooks = { detach(): void; hungUp?(): Promise<void>; ended?(result: EngineResult): void };

const HUNG_UP_LAUNCH: ActorOutcome = { kind: 'failed', sessionId: '', reason: HUNG_UP };

type DeskOpening = { readonly desk: OwnerDesk; readonly parts: DeskParts };

function deskOpening<Machine extends RunMachine, Parts, Tracing>(wiring: RunWiring<Machine, Parts, Tracing>, control: RunControl<Machine>): DeskOpening | undefined {
  const desk = new OwnerDesk(control);
  const parts = wiring.desk?.(control, deskTools(control, desk));
  if (parts === undefined) return undefined;
  control.awaitDesk();
  return { desk, parts };
}

async function seatDesk<Machine extends RunMachine>(scope: ExecutionScope<RunSnapshot>, control: RunControl<Machine>, opening: DeskOpening): Promise<void> {
  try {
    const opened = await scope.open(
      () => opening.parts.open((line) => control.printLine(line)),
      (desk) => desk.release(),
    );
    opening.desk.seat(opened);
    control.seatDesk(opening.desk);
  } catch (error) {
    control.notice(deskNotOpenedText(errorText(error)));
    control.seatDesk(undefined);
  }
}

export type OpenResult<Machine extends RunMachine, Tracing> = { kind: 'opened'; run: OpenedRun<Machine, Tracing> } | { kind: 'refused'; message: string };

export async function openRun<Machine extends RunMachine, Parts, Tracing>(wiring: RunWiring<Machine, Parts, Tracing>, request: RunRequest, hostKey?: string): Promise<OpenResult<Machine, Tracing>> {
  if (wiring.hostReserved && (hostKey === undefined || !wiring.hostReserved(hostKey))) return { kind: 'refused', message: unreservedHost(request.specId, hostKey) };
  const claim = await claimExecution(wiring.claims, wiring.store, request.specId, request.kind);
  if (claim.kind === 'refused') return { kind: 'refused', message: refusalText(request.specId, claim.refusal) };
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

async function openClaimed<Machine extends RunMachine, Parts, Tracing>(wiring: RunWiring<Machine, Parts, Tracing>, asked: RunRequest, claim: ClaimedRun, hostKey: string | undefined): Promise<OpenResult<Machine, Tracing>> {
  const refuse = (message: string): OpenResult<Machine, Tracing> => {
    claim.release();
    return { kind: 'refused', message };
  };
  const moved = asked.kind === 'resume' && claim.previous ? notesPlaceChange(asked.specId, claim.previous, wiring) : undefined;
  if (moved !== undefined) return refuse(moved);
  const record = await wiring.record(asked.specId);
  const facts = await record.spec();
  const request = frontMatterChoice(asked, facts);
  if (facts.mode !== RUN_MODE) return refuse(sessionFlowRefusal(request.specId, facts.mode));
  if (request.kind === 'start' && facts.status === 'done') return refuse(`${request.specId} is closed`);
  const notice = request.kind === 'start' ? await record.hookNotice() : '';
  if (notice) return refuse(`${request.specId}: not started: ${notice}`);
  const autonomy = chosenAutonomy(request, facts);
  const { definition } = wiring;
  const chosen = autonomy === undefined ? undefined : answerPolicyNamed(definition, autonomy);
  if (chosen?.kind === 'refused') return refuse(`${request.specId}: ${chosen.reason}`);
  const opening = { agentsAnswer: agentsAnswer(request, facts, claim.previous, chosen?.policy), branch: await record.branchFacts() };
  const guarded = wiring.claims.opening.admit(claim, definition.guards, opening);
  if (guarded !== undefined) return refuse(refusalText(request.specId, guarded));
  await wiring.sshAgents.stopStale();
  const base: RunSnapshot =
    request.kind === 'start' || !claim.previous
      ? newSnapshot(request.specId, facts.auto, { runId: claim.id, pid: wiring.ownPid, at: new Date(wiring.clock.now()).toISOString() })
      : { ...claim.previous, pid: wiring.ownPid };
  const answered = request.answers === undefined ? {} : { sequences: sequencesAfter(base.sequences, { kind: 'facts-read', sequence: CLOSE_SEQUENCE, facts: request.answers }) };
  const snapshot: RunSnapshot = {
    ...base,
    ...answered,
    autonomy: namedAutonomy(autonomy),
    notesBackend: wiring.notesBackend,
    notesFolder: wiring.notesFolder,
    vaultName: wiring.vaultName,
  };
  const scope = await ExecutionScope.claimed(claim, snapshot, (state) => wiring.store.save(state));
  const keyedParts = await wiring.loadKeyedParts?.();
  const control = wiring.control({ record, scope, progress: wiring.progress(request.specId), keyedParts, served: wiring.specParts?.(request.specId), meter: wiring.meter });
  const desk = deskOpening(wiring, control);
  const planned = checkedDefinition(definition, partKeysOf(control.keyedParts));
  if (planned.kind === 'refused') for (const refusal of planned.refusals) control.notice(`plan check ${refusal.rule}: ${refusal.reason}`);
  const engine = new SpecRunEngine<Machine, Tracing>({
    control,
    runners: (launch) => (control.hangingUp() ? outcomeRunner(launch, async () => HUNG_UP_LAUNCH) : wiring.runners(launch)),
    worktrees: wiring.worktrees(facts, record.actionPlace().ports.history),
    specText: () => wiring.specText(facts),
  });
  try {
    if (desk !== undefined) await seatDesk(scope, control, desk);
    await (request.kind === 'start' ? engine.baseline() : control.save());
  } catch (error) {
    await control.closeDesk();
    await control.release().catch(() => undefined);
    await scope.close();
    throw error;
  }
  const run: OpenedRun<Machine, Tracing> = { request, hostKey, control, engine, release: () => scope.close(), hungUp: () => Promise.resolve(), ended: () => {} };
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

function turnsOn<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>): boolean {
  const { control, request } = run;
  if (control.snapshot.auto) return false;
  const auto = requestedAuto(request);
  if (auto !== undefined) return auto;
  return control.snapshot.autonomy !== undefined && control.agentsAnswerAt(control.snapshot.actor);
}

async function writeAuto<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>): Promise<void> {
  const { control } = run;
  const on = control.snapshot.auto || turnsOn(run);
  const renamed = (await control.record.spec()).autonomy !== (control.snapshot.autonomy ?? '');
  if (on === control.snapshot.auto && !renamed) return;
  await control.own.setAuto(on, control.snapshot.autonomy);
  control.apply({ kind: 'fields-set', fields: { auto: on } });
  await control.save();
}

async function applyAuto<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>): Promise<EngineResult | undefined> {
  if (requestedAuto(run.request) === false && run.control.snapshot.auto) return run.engine.leaveAuto();
  await writeAuto(run);
  return undefined;
}

export async function beginRun<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>): Promise<EngineResult | undefined> {
  if (run.request.kind === 'resume') {
    const leavingAuto = requestedAuto(run.request) === false && run.control.snapshot.auto;
    if (!leavingAuto) await writeAuto(run);
    const resumed = await run.engine.resume(run.request.acceptLines === true, { leavingAuto });
    if (resumed) return resumed;
  }
  return applyAuto(run);
}

export async function driveRun<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>, last: RunStep): Promise<EngineResult> {
  if (run.control.hangingUp()) return { status: 'failed', reason: HUNG_UP };
  return run.engine.runUntil(last);
}

const FINAL_STATUS: Record<EngineResult['status'], RowStatus | undefined> = {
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

export async function endRun<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>, ended: EngineResult): Promise<EngineResult> {
  const result = redactedResult(ended, run.control.redactor);
  const status = FINAL_STATUS[result.status];
  if (status && !run.control.hangingUp()) run.control.apply({ kind: 'fields-set', fields: { status } });
  await run.control.closeDesk();
  try {
    await run.control.save();
    await run.control.release();
  } finally {
    await run.hungUp();
    run.ended(result);
    await run.release();
  }
  await run.control.showEnd(result);
  return result;
}

function sliceRunOf(end: HostedBranchEnd): SliceRun {
  return { slice: end.name, kind: end.kind, ...(end.reason === undefined ? {} : { reason: end.reason }) };
}

function hostedRun<Machine extends RunMachine, Tracing>(run: OpenedRun<Machine, Tracing>): HostedExecution<unknown, Tracing> {
  return {
    begin: () => beginRun(run),
    drive: async (lastStep) => {
      if (!isRunStep(lastStep)) throw new Error(notAStepText(run.request.specId, lastStep));
      return driveRun(run, lastStep);
    },
    lead: async () => {
      const lead = await run.engine.developerLead();
      return lead.kind === 'result' ? { kind: 'ended', end: lead.result } : { kind: 'branches', branches: lead.slices, concurrency: lead.concurrency };
    },
    branch: async (item, tracing) => {
      const ended = await run.engine.runSlice(item, tracing);
      return { name: ended.slice, kind: ended.kind, ...(ended.reason === undefined ? {} : { reason: ended.reason }) };
    },
    join: (ends) => run.engine.developerJoin(ends.map(sliceRunOf)),
    end: (result) => endRun(run, result),
    observe: (observation) => run.control.observe(observation),
    stopAgents: () => run.control.stopAgents(),
    liveness: () => run.control.liveness(),
  };
}

export function specRunHost<Machine extends RunMachine, Parts, Tracing>(wiring: RunWiring<Machine, Parts, Tracing>): ExecutionHost<RunRequest, unknown, Tracing> {
  return {
    open: async (request, hostKey) => {
      const opened = await openRun(wiring, request, hostKey);
      return opened.kind === 'refused' ? opened : { kind: 'opened', execution: hostedRun(opened.run) };
    },
  };
}

const STAYS_IN_PROCESS = () => {};

export function openedScopes<Machine extends RunMachine, Tracing>(): HostedScopes<OpenedRun<Machine, Tracing>> {
  return {
    subjectOf: (opened) => opened.request.specId,
    hostKeyOf: (opened) => opened.hostKey,
    hangupOf: (opened, decided) => hangupHandler(runHangupSteps(opened.control, STAYS_IN_PROCESS, decided)),
    endFailed: async (opened) => {
      await endRun(opened, { status: 'failed', reason: WORKFLOW_ENDED });
    },
  };
}

export function storedRunRow(snapshot: RunSnapshot, status: RowStatus): StoredRow {
  return { subject: snapshot.specId, rowId: snapshot.runId, status, ...(snapshot.step ? { step: snapshot.step } : {}), ...(snapshot.stop ? { stop: snapshot.stop } : {}) };
}
