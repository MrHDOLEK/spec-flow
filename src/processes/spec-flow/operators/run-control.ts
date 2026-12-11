import type { Clock } from '#lib/clock';
import type { Redactor } from '#lib/secret-redaction';
import { errorText } from '#lib/error-text';
import type { HumanChannel, KeyedParts, LivenessRow, MeterSink, ProgressSink } from '#engine/io';
import {
  type Answerer,
  type AskedQuestion,
  type AskHumanResult,
  type ContextAttachment,
  contextWhat,
  costText,
  type DeepReadonly,
  DEFAULT_WAIT_FOR,
  ENDED,
  type EngineResult,
  type HumanRequest,
  type MeterEvent,
  type ModeName,
  type PermissionOutcome,
  type PermissionSettings,
  type PolicyFacts,
  type ProgressEvent,
  type SequenceEntry,
  type ShownPermission,
  STARTED,
  type ToldWords,
  type WaitingQuestion,
  type WordsOutcome,
} from '#engine/values';
import { HumanGate } from '#engine/operators';
import { type AnswerPolicy, nextMode, type PermissionMode } from '#engine/rules';
import type { RecordedWrite } from '#engine/storage';
import { shownStatusOf } from '#engine/reducers';
import {
  type ActionOutcome,
  ACTORS,
  END_STATE_HOLD_MS,
  AUTONOMY,
  COMMAND_MARK,
  DESK_CAP_REACHED,
  DESK_KEY,
  DESK_LINE_LIMIT_BYTES,
  DESK_NOT_AVAILABLE,
  DESK_QUEUE_LIMIT,
  DESK_STOPPED,
  deskReplyLine,
  droppedLinesText,
  hungUpLine,
  interruptingText,
  laneStartedLine,
  LINE_TOO_LONG,
  LOG_WRITTEN,
  type LanguageSettings,
  logLines,
  modeSwitchLine,
  nameRefused,
  notWorkingText,
  OWNER_WORDS_DETAIL,
  paneOpenedText,
  TOLD_WAITING,
  type PendingPrompt,
  paneRole,
  permissionDetail,
  plainBody,
  plainLine,
  type PromptOwner,
  QUEUE_FULL,
  RENAME_USAGE,
  renamedReply,
  RUN_ENDING_REASON,
  REQUEST_KIND,
  RUN_EVENT_BYTES,
  RUN_EVENT_KINDS,
  RUN_EVENT_LINES,
  RUN_OWNER,
  type RunEvent,
  runFields,
  runNameLine,
  runNameOf,
  type RunSnapshot,
  runTitle,
  SECRET_NAME_REASON,
  SPEC_LOG,
  type SpecPlace,
  STOP,
  type SpecTraits,
  statusLine,
  suspendLine,
  type Suspension,
  TOLD_COMMAND,
  TURN_ROLE,
  type WrittenLine,
} from '../values/index.ts';
import { decideStop, DEFAULT_PERMISSIONS } from '../rules/index.ts';
import { liveAskRoundOpen } from '../reducers/index.ts';
import { type LaunchPolicy, type PermissionAsker, type RunMachine, runNote } from '../io/index.ts';
import { askOwner, type AskOwnerInput } from './ask-owner.ts';
import { NoteInbox } from './note-inbox.ts';
import { commandLineOf, ownerCommand, type RunPlace, toldWhole } from './owner-commands.ts';
import type { DeskLines } from './owner-desk.ts';
import { PromptQueue, type QueueSuspension } from './prompt-queue.ts';
import { StatusSigns } from './status-signs.ts';
import type { SpecRunRecord } from './closing-record.ts';

function plainOutcome(outcome: ActionOutcome, line: (text: string) => string): ActionOutcome {
  if ('written' in outcome) return { written: line(outcome.written) };
  if ('refused' in outcome) return { refused: line(outcome.refused) };
  return { left: line(outcome.left) };
}

export type CheckedParts = {
  readonly context: Readonly<Record<string, readonly ContextAttachment[]>>;
  readonly sequences: Readonly<Record<string, readonly SequenceEntry[]>>;
};

export type ProcessRules = {
  readonly permissions: readonly PermissionMode[];
  readonly plan: CheckedParts | undefined;
  readonly keyedParts: KeyedParts;
  answerPolicy(name: string): AnswerPolicy<SpecPlace, SpecTraits>;
};

export type ControlScope = {
  readonly state: DeepReadonly<RunSnapshot>;
  apply(event: RunEvent): void;
  save(): Promise<void>;
};

export type ClaimedLineParts = {
  claim(note: string, line: string): WrittenLine;
  withdraw(written: WrittenLine): void;
  save(line: string): Promise<void>;
};

export type LineClaims = (parts: ClaimedLineParts) => RecordedWrite;

export type RunControlDeps<Machine extends RunMachine = RunMachine> = {
  record: SpecRunRecord;
  terminal: HumanChannel;
  permissionMinutes: number;
  today: () => string;
  progress: ProgressSink;
  languages: LanguageSettings;
  redactor: Redactor;
  clock: Clock;
  ownPid: number;
  alive(pid: number): boolean;
  machine(control: RunControl<Machine>): Machine;
  rules: ProcessRules;
  lineClaims: LineClaims;
  meter?: MeterSink | undefined;
  waitFor?: readonly string[] | undefined;
  permissions?: PermissionSettings | undefined;
  uid?: number | undefined;
};

const HUMAN_ANSWERS: Answerer = { kind: 'human' };

type LeftQuestions = { readonly suspension: Suspension; readonly result: AskHumanResult };

type QueuedLine = { readonly kind: 'command' | 'desk'; readonly line: string };

type DeskSeat = 'none' | 'opening' | 'seated' | 'closed';

type KeptLine = { readonly line: string; readonly bytes: number };

const TEXT_BYTES = new TextEncoder();

function recentLine(event: ProgressEvent): string {
  return `${event.at.toISOString()} ${event.stage}${event.lane === undefined ? '' : ` ${event.lane}`}: ${event.what}`;
}

export class RunControl<Machine extends RunMachine = RunMachine> implements RunPlace {
  readonly specId: string;
  readonly redactor: Redactor;
  readonly clock: Clock;
  readonly agentAborts = new Set<AbortController>();
  readonly interrupts = new Map<string, () => void>();
  readonly promptQueue: PromptQueue;
  readonly queue: PermissionAsker;
  readonly own: SpecRunRecord;
  readonly inbox: NoteInbox;
  readonly writing: RecordedWrite;
  readonly machine: Machine;
  readonly signs: StatusSigns;
  readonly #deps: RunControlDeps<Machine>;
  readonly #scope: ControlScope;
  readonly #grants = new Set<string>();
  readonly #pending: PendingPrompt[] = [];
  readonly #writes = new Map<string, Promise<void>[]>();
  #first: Suspension | undefined;
  #suspending: Promise<void> | undefined;
  #hangingUp = false;
  #ending = false;
  #hostsOpened = false;
  #hostCalls: Promise<void> = Promise.resolve();
  readonly #openSessions = new Set<string>();
  readonly #highestMode: ModeName;
  #mode: ModeName;
  #deskSeat: DeskSeat = 'none';
  #desk: DeskLines | undefined;
  readonly #deskQueue: QueuedLine[] = [];
  #deskDrain: Promise<void> | undefined;
  #capShown = false;
  readonly #recent: KeptLine[] = [];

  constructor(deps: RunControlDeps<Machine>, scope: ControlScope) {
    this.#deps = deps;
    this.#scope = scope;
    this.specId = scope.state.specId;
    this.redactor = deps.redactor;
    this.clock = deps.clock;
    this.writing = deps.lineClaims({
      claim: (note, line) => {
        const written = { note, line };
        this.apply({ kind: 'element-added', field: 'writtenLines', element: written });
        return written;
      },
      withdraw: (written) => {
        this.apply({ kind: 'element-removed', field: 'writtenLines', element: written });
      },
      save: (line) => this.#saveRecord(line),
    });
    this.promptQueue = new PromptQueue({
      clock: deps.clock,
      terminal: deps.terminal,
      permissionMinutes: deps.permissionMinutes,
      onWait: (prompt) => {
        this.machine.stallPaused(prompt.owner);
        this.signs.waiting(prompt);
      },
      onAnswer: (prompt) => {
        this.machine.stallResumed(prompt.owner);
        this.signs.answered(prompt);
      },
      onShow: () => deps.progress.hold(),
      onHide: () => deps.progress.release(),
    });
    this.queue = { askPermission: (owner, permission) => this.#askPermission(owner, permission) };
    this.own = this.#ownRecord(deps.record);
    this.inbox = new NoteInbox({
      notes: { noteLog: (note, line) => this.own.noteLog(note, line), noteText: (note) => deps.record.noteText(note) },
      noteOf: (owner) => this.snapshot.sessions[owner]?.noteActor ?? owner,
      told: (told) => this.#progress(told.asker, `${TOLD_WAITING}${told.words}`),
    });
    const permissions = deps.permissions ?? DEFAULT_PERMISSIONS;
    this.#mode = permissions.start;
    this.#highestMode = permissions.highest;
    if (deps.terminal.present) deps.terminal.listen?.((line) => this.#ownerLineCaught(line));
    deps.terminal.control?.({ interrupt: (owner) => this.interrupt(owner), switchMode: () => this.switchMode() });
    deps.terminal.showMode?.(this.#mode);
    this.machine = deps.machine(this);
    this.signs = new StatusSigns({
      specId: this.specId,
      show: (state) => deps.terminal.showState?.(state),
      done: (agentKey) => deps.terminal.showDone?.(agentKey),
      ownerOf: (owner) => this.viewOwner(owner),
    });
    this.#showTitle();
  }

  get policy(): LaunchPolicy {
    return this.machine.policy;
  }

  liveness(): LivenessRow[] {
    return this.machine.liveness();
  }

  working(): string[] {
    return this.machine.working();
  }

  contextRead(subjectKey: string, actor: string, origins: readonly string[]): void {
    this.machine.contextRead(subjectKey, actor, origins);
  }

  inPhase<T>(name: string, work: () => Promise<T>): Promise<T> {
    return this.machine.inPhase(name, work);
  }

  observe(observation: unknown): void {
    this.machine.observe(observation);
  }

  release(): Promise<void> {
    this.#ending = true;
    return this.machine.release();
  }

  permissionMode(): ModeName {
    return this.#mode;
  }

  get permissionModes(): readonly PermissionMode[] {
    return this.#deps.rules.permissions;
  }

  switchMode(): string {
    this.#mode = nextMode(this.permissionModes, this.#mode, this.#highestMode, { uid: this.#deps.uid });
    const line = modeSwitchLine(this.#mode);
    this.notice(line);
    this.#deps.terminal.showMode?.(this.#mode);
    return line;
  }

  interrupt(owner: string): string {
    if (owner === DESK_KEY) return this.#desk?.interrupt() === true ? DESK_STOPPED : notWorkingText(owner);
    const owners = [...this.interrupts.keys()].filter((working) => working === owner || this.viewOwner(working) === owner);
    if (owners.length === 0) return notWorkingText(owner);
    for (const working of owners) {
      this.promptQueue.withdraw(working);
      this.interrupts.get(working)?.();
    }
    return interruptingText(owners);
  }

  now(): Date {
    return new Date(this.clock.now());
  }

  #progress(owner: string, what: string): void {
    const session = this.snapshot.sessions[owner];
    const event: ProgressEvent = {
      at: this.now(),
      subject: this.specId,
      stage: session?.noteActor ?? owner,
      step: this.snapshot.step,
      what,
    };
    if (session?.role === TURN_ROLE.slice) event.lane = owner;
    this.#keepRecent(event);
    this.#deps.progress.event(event);
  }

  #keepRecent(event: ProgressEvent): void {
    if (!RUN_EVENT_KINDS.some((kind) => event.what.startsWith(kind))) return;
    const line = recentLine(event);
    this.#recent.push({ line, bytes: TEXT_BYTES.encode(line).length + 1 });
    while (this.#recent.length > RUN_EVENT_LINES || this.#recentBytes() > RUN_EVENT_BYTES) this.#recent.shift();
  }

  #recentBytes(): number {
    return this.#recent.reduce((sum, kept) => sum + kept.bytes, 0);
  }

  recentLines(): string[] {
    return this.#recent.map((kept) => this.redactor.redact(kept.line));
  }

  sideTurn(busy: boolean): void {
    this.#deps.terminal.showSideTurn?.(busy);
  }

  deskReply(text: string): void {
    const shown = this.redactor.redact(text);
    const { terminal } = this.#deps;
    if (terminal.transcript) terminal.transcript({ kind: 'text', agentKey: DESK_KEY, text: shown });
    else this.#print(deskReplyLine(DESK_KEY, shown));
  }

  notice(what: string): void {
    this.#progress(this.snapshot.actor || RUN_OWNER, what);
  }

  awaitDesk(): void {
    if (this.#deskSeat === 'none') this.#deskSeat = 'opening';
  }

  seatDesk(desk: DeskLines | undefined): void {
    if (this.#deskSeat === 'closed') {
      desk?.stop();
      return;
    }
    const opening = this.#deskSeat === 'opening';
    this.#desk = desk;
    this.#deskSeat = desk === undefined ? 'none' : 'seated';
    if (desk === undefined && opening) this.#print(DESK_NOT_AVAILABLE);
    this.#drainDesk();
  }

  closeDesk(): Promise<void> {
    this.#dropDesk();
    return this.#deskDrain ?? Promise.resolve();
  }

  printLine(line: string): void {
    this.#print(this.redactor.redact(line));
  }

  #print(line: string): void {
    this.#deps.terminal.print?.(line);
  }

  #printAll(lines: readonly string[]): void {
    for (const line of lines) this.#print(line);
  }

  async #ownerLine(typed: string): Promise<void> {
    const line = typed.trim();
    if (line === '') return;
    if (TEXT_BYTES.encode(line).length > DESK_LINE_LIMIT_BYTES) {
      this.#print(LINE_TOO_LONG);
      return;
    }
    const command = commandLineOf(line);
    if (command !== undefined) {
      if (command.name === TOLD_COMMAND && this.#deskWaits()) {
        this.#queueLine({ kind: 'command', line: command.line });
        return;
      }
      this.#printAll(await ownerCommand(command.line, this));
      return;
    }
    if (this.#deskSeat === 'none') this.#printAll(await this.#withoutDesk(line));
    else if (this.#deskSeat === 'closed') this.#print(droppedLinesText(1));
    else this.#queueLine({ kind: 'desk', line });
  }

  #ownerLineCaught(line: string): void {
    this.#ownerLine(line).catch((error: unknown) => this.#notHandled(error));
  }

  #notHandled(error: unknown): void {
    this.#print(`words not handled: ${errorText(error)}`);
  }

  #withoutDesk(line: string): Promise<string[]> {
    return line.startsWith(COMMAND_MARK) ? ownerCommand(line, this) : toldWhole(this, line);
  }

  #deskWaits(): boolean {
    return this.#deskSeat === 'opening' || this.#deskDrain !== undefined || this.#deskQueue.length > 0;
  }

  #queueLine(queued: QueuedLine): void {
    if (this.#deskQueue.length >= DESK_QUEUE_LIMIT) {
      this.#print(QUEUE_FULL);
      return;
    }
    this.#deskQueue.push(queued);
    this.#drainDesk();
  }

  #drainDesk(): void {
    if (this.#deskDrain !== undefined || this.#deskSeat === 'opening' || this.#deskQueue.length === 0) return;
    this.#deskDrain = this.#drainedDesk().finally(() => {
      this.#deskDrain = undefined;
      this.#drainDesk();
    });
  }

  async #drainedDesk(): Promise<void> {
    for (let queued = this.#deskQueue.shift(); queued !== undefined; queued = this.#deskQueue.shift()) {
      try {
        this.#printAll(await this.#queuedLine(queued));
      } catch (error) {
        this.#notHandled(error);
      }
    }
  }

  async #queuedLine(queued: QueuedLine): Promise<string[]> {
    if (queued.kind === 'command') return ownerCommand(queued.line, this);
    const desk = this.#desk;
    if (this.#deskSeat !== 'seated' || desk === undefined) return this.#withoutDesk(queued.line);
    const outcome = await desk.take(queued.line);
    if (outcome === 'fallback') return this.#withoutDesk(queued.line);
    if (outcome !== 'capped') return [];
    const notice = this.#capShown ? [] : [DESK_CAP_REACHED];
    this.#capShown = true;
    return [...notice, ...(await this.#withoutDesk(queued.line))];
  }

  #dropDesk(): void {
    if (this.#deskSeat === 'none' || this.#deskSeat === 'closed') return;
    const dropped = this.#deskQueue.splice(0).length;
    this.#deskSeat = 'closed';
    this.#desk?.stop();
    if (dropped > 0) this.#print(droppedLinesText(dropped));
  }

  get keyedParts(): KeyedParts {
    return this.#deps.rules.keyedParts;
  }

  checkedPlan(): CheckedParts | undefined {
    return this.#deps.rules.plan;
  }

  get answerPolicy(): AnswerPolicy<SpecPlace, SpecTraits> {
    const name = this.snapshot.autonomy ?? (this.snapshot.auto ? AUTONOMY.auto : AUTONOMY.noauto);
    return this.#deps.rules.answerPolicy(name);
  }

  agentsAnswerAt(step: string): boolean {
    return this.answerPolicy.agentAnswersAt(this.#policyFacts(step, false));
  }

  humanAnswers(step: string, question: WaitingQuestion, humanRound = false): boolean {
    const request: HumanRequest = { kind: REQUEST_KIND.question, subkind: question.kind, text: question.text, tags: [] };
    return this.#answerer(step, request, humanRound).kind === 'human';
  }

  #answerer(step: string, request: HumanRequest, humanRound: boolean): Answerer {
    if (!this.snapshot.auto) return HUMAN_ANSWERS;
    return this.answerPolicy.answerer(request, this.#policyFacts(step, humanRound));
  }

  #policyFacts(step: string, humanRound: boolean): PolicyFacts<SpecPlace> {
    const actors: readonly string[] = ACTORS;
    return { step, stepIndex: actors.indexOf(step), place: { waitFor: this.#deps.waitFor ?? DEFAULT_WAIT_FOR }, humanRound };
  }

  get record(): SpecRunRecord {
    return this.#deps.record;
  }

  get terminal(): HumanChannel {
    return this.#deps.terminal;
  }

  today(): string {
    return this.#deps.today();
  }

  get snapshot(): DeepReadonly<RunSnapshot> {
    return this.#scope.state;
  }

  apply(event: RunEvent): void {
    this.#scope.apply(event);
  }

  async save(): Promise<void> {
    await this.#scope.save();
  }

  #shownLine(text: string): string {
    return this.redactor.redact(plainLine(text));
  }

  #ownRecord(record: SpecRunRecord): SpecRunRecord {
    const shownLine = (text: string): string => this.#shownLine(text);
    const shownBody = (text: string): string => this.redactor.redact(plainBody(text));
    const own: Partial<SpecRunRecord> = {
      setClarify: (actor, body) => record.setClarify(actor, shownBody(body)),
      addDecision: (line) => record.addDecision(shownLine(line)),
      sectionLine: (actor, section, text) => record.sectionLine(actor, section, shownLine(text)),
      appendPostmortem: (text) => record.appendPostmortem(shownBody(text)),
      tickPostmortemAction: (action, outcome) => record.tickPostmortemAction(action, plainOutcome(outcome, shownLine)),
      writeRowResults: (results) => record.writeRowResults(results.map((entry) => ({ ...entry, result: shownLine(entry.result) }))),
      noteLog: async (actor, line) => {
        const plain = shownLine(line);
        this.wrote(actor, plain);
        await this.writing(actor, (recorder) => record.noteLog(actor, plain, recorder));
      },
      bump: async (step, status, line) => {
        const plain = shownLine(line);
        this.wrote(SPEC_LOG, plain);
        await this.writing(SPEC_LOG, (recorder) => record.bump(step, status, plain, recorder));
      },
      openNote: async (actor, critic, title) => {
        await this.writing(actor, (recorder) => record.openNote(actor, critic, shownLine(title), recorder));
        const count = logLines(await record.noteText(actor)).length;
        this.apply({ kind: 'entry-set', field: 'checkedCounts', key: actor, entry: count });
      },
    };
    return new Proxy(record, {
      get: (target, name) => {
        const value = Object.hasOwn(own, name) ? own[name as keyof SpecRunRecord] : Reflect.get(target, name);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  grant(sessionId: string, inputHash: string): void {
    this.#grants.add(`${sessionId} ${inputHash}`);
  }

  takeGrant(sessionId: string, inputHash: string): boolean {
    return this.#grants.delete(`${sessionId} ${inputHash}`);
  }

  async noteLog(noteActor: string, line: string): Promise<void> {
    await this.own.noteLog(noteActor, line);
  }

  hangingUp(): boolean {
    return this.#hangingUp;
  }

  suspended(): Suspension | undefined {
    return this.#first;
  }

  suspend(noteActor: string, suspension: Suspension): Promise<void> {
    this.#dropDesk();
    this.#suspending ??= this.#writeSuspension(noteActor, suspension);
    return this.#suspending;
  }

  async #writeSuspension(noteActor: string, stopped: Suspension): Promise<void> {
    const suspension = { ...stopped, detail: this.#shownLine(stopped.detail) };
    this.#first = suspension;
    this.apply({
      kind: 'fields-set',
      fields: {
        stop: suspension.stop,
        stopDetail: suspension.detail,
        queue: [...this.#pending],
        openQuestions: this.#pending.flatMap((prompt) => (prompt.kind === 'question' ? prompt.questions.map((question) => question.id) : [])),
      },
    });
    await this.save();
    await this.own.noteLog(noteActor, suspendLine(suspension));
  }

  async #saveRecord(line: string): Promise<void> {
    try {
      await this.save();
    } catch (error) {
      this.notice(`record of a line not saved: ${line}: ${errorText(error)}`);
    }
  }

  wrote(actor: string, line: string): void {
    this.#progress(actor, `${LOG_WRITTEN}${line}`);
  }

  sessionStarted(owner: string, sessionId: string): void {
    const known = this.snapshot.sessions[owner];
    this.apply({ kind: 'entry-set', field: 'sessions', key: owner, entry: { role: TURN_ROLE.actor, noteActor: owner, ...known, sessionId } });
    if (known?.role === TURN_ROLE.slice && known.sessionId !== sessionId) {
      this.#written(owner, this.own.noteLog(known.noteActor, laneStartedLine(owner, known.worktree ?? '', sessionId)));
    }
    this.machine.activityStarted(owner);
    this.#openSessions.add(owner);
    this.#progress(owner, `${STARTED}${sessionId}`);
    this.#written(owner, this.#showStep(owner), this.#requeueWords(owner), this.save());
  }

  #written(owner: string, ...writes: Promise<void>[]): void {
    this.#writes.set(owner, [...(this.#writes.get(owner) ?? []), ...writes]);
  }

  #showStep(owner: string): Promise<void> {
    const session = this.snapshot.sessions[owner];
    const place = { specId: this.specId, actor: session?.noteActor ?? owner, step: this.snapshot.step };
    const shown = { ...place, label: paneRole(owner, session) };
    const agent = session?.role === TURN_ROLE.slice ? { ...shown, slice: owner } : shown;
    const opening = !this.#hostsOpened;
    this.#hostsOpened = true;
    const stepCall = this.#hostCalls.then(async () => {
      if (!(await this.machine.stepShown(opening, place, agent))) return;
      const paneOwner = this.viewOwner(owner);
      this.#deps.terminal.showPaneOpened?.(paneOwner);
      this.#print(paneOpenedText(this.specId, paneOwner));
    });
    this.#hostCalls = stepCall.catch(() => undefined);
    return stepCall;
  }

  #showTitle(): void {
    const text = runTitle(this.specId, this.snapshot.runName);
    this.#deps.terminal.showTitle?.(text);
    const shown = this.#hostCalls.then(() => this.machine.nameShown(text));
    this.#hostCalls = shown.catch((error: unknown) => {
      this.notice(`title not shown: ${errorText(error)}`);
    });
  }

  async rename(words: string): Promise<string[]> {
    if (this.#ending || this.#hangingUp) return [nameRefused(RUN_ENDING_REASON)];
    if (words.trim() === '') return [runNameLine(this.snapshot.runName), RENAME_USAGE];
    const check = runNameOf(words);
    if ('refusal' in check) return [nameRefused(check.refusal), RENAME_USAGE];
    if (this.redactor.redact(check.name) !== check.name) return [nameRefused(SECRET_NAME_REASON), RENAME_USAGE];
    this.apply({ kind: 'fields-set', fields: { runName: check.name } });
    await this.save();
    if (!this.#ending && !this.#hangingUp) this.#showTitle();
    return [renamedReply(runTitle(this.specId, check.name))];
  }

  stopAgents(): void {
    for (const abort of this.agentAborts) abort.abort();
  }

  sessionClosed(owner: string): void {
    if (!this.#openSessions.delete(owner)) return;
    this.#progress(owner, `${ENDED}${costText(undefined)}`);
  }

  observeMeter(event: MeterEvent): void {
    this.#progress(event.agentKey, contextWhat(event));
    this.#deps.meter?.({ ...event, subject: this.specId });
  }

  streamed(owner: string, what: string): void {
    if (what.startsWith(ENDED)) this.#openSessions.delete(owner);
    this.#progress(owner, what);
  }

  async #requeueWords(owner: string): Promise<void> {
    try {
      await this.inbox.requeue(owner);
    } catch (error) {
      this.#progress(owner, `told words not read: ${errorText(error)}`);
    }
  }

  viewOwner(owner: string): string {
    const session = this.snapshot.sessions[owner];
    return session?.role === TURN_ROLE.slice ? owner : (session?.noteActor ?? owner);
  }

  statusLines(): string[] {
    const sessions = Object.entries(this.snapshot.sessions).map(([owner, session]) => ({ owner, ...session }));
    const head = statusLine(this.snapshot, shownStatusOf(runFields(this.snapshot), { ownPid: this.#deps.ownPid, alive: (pid) => this.#deps.alive(pid) }));
    return this.machine.activityLines(head, sessions);
  }

  finished(): string[] {
    const current = (ACTORS as readonly string[]).indexOf(this.snapshot.actor);
    const pastActors = this.snapshot.actor === '' ? [] : current < 0 ? [...ACTORS] : ACTORS.slice(0, current);
    const doneSessions = Object.entries(this.snapshot.sessions)
      .filter(([, session]) => session.done === true)
      .map(([owner]) => owner);
    return [...pastActors, ...doneSessions];
  }

  slicesAtWork(actor: string): string[] {
    return this.working().filter((owner) => {
      const session = this.snapshot.sessions[owner];
      return session?.role === TURN_ROLE.slice && session.noteActor === actor;
    });
  }

  known(): string[] {
    return [...new Set<string>([...ACTORS, ...Object.keys(this.snapshot.sessions)])];
  }

  tell(owner: string, words: string): Promise<ToldWords> {
    return this.inbox.tell(owner, words);
  }

  async settled(): Promise<void> {
    while (this.#writes.size > 0) await Promise.all([...this.#writes.keys()].map((owner) => this.sessionSettled(owner)));
  }

  async sessionSettled(owner: string): Promise<void> {
    for (let writes = this.#writes.get(owner); writes !== undefined; writes = this.#writes.get(owner)) {
      this.#writes.delete(owner);
      await Promise.all(writes);
    }
  }

  async stopRequested(noteActor: string, name: string, line: string, entry?: string): Promise<string> {
    const decision = decideStop(name, line, this.#answerer(noteActor, { kind: REQUEST_KIND.stop, subkind: name, text: line, tags: [] }, false));
    if (decision.kind === 'suspend' && name === STOP.postmortemActions && entry !== undefined) this.apply({ kind: 'fields-set', fields: { postmortemEntry: entry } });
    if (decision.kind === 'suspend') await this.suspend(noteActor, decision.suspension);
    if (decision.kind === 'listed') await this.own.noteLog(noteActor, decision.logLine);
    return decision.reply;
  }

  async askOwner(asker: PromptOwner, noteActor: string, questions: AskedQuestion[]): Promise<AskHumanResult> {
    const pending: PendingPrompt = { kind: 'question', owner: asker.owner, noteActor, sessionId: asker.sessionId, questions };
    this.#pending.push(pending);
    this.apply({ kind: 'fields-set', fields: { openQuestions: questions.map((question) => question.id) } });
    await this.save();
    try {
      const input: AskOwnerInput = {
        record: this.own,
        queue: this.promptQueue,
        suspender: this,
        asker,
        actor: noteActor,
        questions,
        waits: this.#waits(noteActor, liveAskRoundOpen(await this.record.noteText(noteActor))),
        today: this.today(),
        languages: this.#deps.languages,
      };
      return await this.#questionsGate(input);
    } finally {
      if (!this.#first) {
        this.#pending.splice(this.#pending.indexOf(pending), 1);
        this.apply({ kind: 'fields-set', fields: { openQuestions: [] } });
      }
    }
  }

  #questionsGate(input: AskOwnerInput): Promise<AskHumanResult> {
    return new HumanGate<AskHumanResult, AskHumanResult, LeftQuestions>('turn-questions', {
      ask: async () => {
        const left: { suspension?: Suspension } = {};
        const result = await askOwner({
          ...input,
          suspender: {
            suspend: async (_actor, suspension) => {
              left.suspension = suspension;
            },
          },
        });
        return left.suspension === undefined ? { kind: 'answered', answer: result } : { kind: 'away', waiting: { suspension: left.suspension, result } };
      },
      hold: (waiting) => this.suspend(input.actor, waiting.suspension),
      held: async (waiting) => waiting.result,
      passed: async (result) => result,
    }).pass();
  }

  #waits(noteActor: string, humanRound: boolean): (question: WaitingQuestion) => boolean {
    return (question) => this.humanAnswers(noteActor, question, humanRound);
  }

  async #askPermission(owner: PromptOwner, permission: ShownPermission): Promise<PermissionOutcome> {
    const noteActor = this.snapshot.sessions[owner.owner]?.noteActor ?? owner.owner;
    const pending: PendingPrompt = {
      kind: 'permission',
      owner: owner.owner,
      noteActor,
      sessionId: owner.sessionId,
      tool: permission.tool,
      inputHash: permission.inputHash,
      title: permission.title,
      detail: permissionDetail(permission, owner.sessionId),
    };
    this.#pending.push(pending);
    await this.save();
    const outcome = await this.promptQueue.askPermission(owner, permission);
    if (!this.#first && outcome.kind !== 'away') this.#pending.splice(this.#pending.indexOf(pending), 1);
    return outcome;
  }

  async askWords(owner: PromptOwner, noteActor: string): Promise<WordsOutcome> {
    const pending: PendingPrompt = { kind: 'words', owner: owner.owner, noteActor, sessionId: owner.sessionId };
    this.#pending.push(pending);
    await this.save();
    const outcome = await this.promptQueue.askWords(owner);
    if (!this.#first && outcome.kind !== 'away') this.#pending.splice(this.#pending.indexOf(pending), 1);
    return outcome;
  }

  async showEnd(result: EngineResult): Promise<void> {
    if (!this.#deps.terminal.showState) return;
    if (!this.signs.ended(result)) return;
    await this.clock.after(END_STATE_HOLD_MS);
  }

  async hangUpChildren(): Promise<void> {
    this.#hangingUp = true;
    this.signs.hungUp();
    this.machine.refuseSpawns();
    this.stopAgents();
    this.#dropDesk();
    await this.machine.endChildren();
  }

  async writeHeldSuspend(suspension: QueueSuspension): Promise<void> {
    const head = this.#pending[0];
    const detail =
      head?.kind === 'permission'
        ? head.detail
        : head?.kind === 'words'
          ? OWNER_WORDS_DETAIL
          : this.#pending.flatMap((prompt) => (prompt.kind === 'question' ? prompt.questions.map((q) => q.id) : [])).join(', ');
    await this.suspend(head?.noteActor ?? (await runNote(this.record, this.snapshot.actor)), { stop: suspension.stop, detail });
    this.apply({ kind: 'fields-set', fields: { status: 'suspended' } });
    await this.save();
  }

  async writeHungUp(cause: string): Promise<void> {
    this.apply({ kind: 'fields-set', fields: { status: 'interrupted' } });
    await this.own.noteLog(await runNote(this.record, this.snapshot.actor), hungUpLine(cause));
    await this.save();
  }
}
