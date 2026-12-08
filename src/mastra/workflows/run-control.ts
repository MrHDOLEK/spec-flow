import type { Environment } from '../../lib/child-environment/index.ts';
import type { StreamEvent } from '../../adapters/coding-agent/index.ts';
import { plainBody, plainLine } from '../../processes/spec-flow/api/index.ts';
import type { ActorServerFactory, LaunchRun, RunObservation } from '../../actor-launch/actor-launch.ts';
import type { ActorProcesses } from '../../adapters/coding-agent/index.ts';
import type { PermissionAsker } from '../../actor-callbacks/owner-permission.ts';
import type { LaunchPolicy } from '../../actor-profiles/launch-plan.ts';
import { type LaunchLog, type StallTimer, compactedLine } from '../../adapters/coding-agent/index.ts';
import { askOwner, type AskedQuestion, type AskOwnerInput, type AskOwnerResult } from '../../owner-prompts/ask-owner.ts';
import { HumanGate } from '../../core/process-engine/operators/index.ts';
import type { HangupDecided, HangupExit, HangupSignal, HangupSteps } from '../../core/process-engine/runtime/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import {
  PromptQueue,
  type OwnerTerminal,
  type PermissionOutcome,
  type PromptOwner,
  type QueueSuspension,
  type ShownPermission,
  type WordsOutcome,
} from '../../owner-prompts/prompt-queue.ts';
import {
  type Answerer,
  type DeepReadonly,
  DEFAULT_WAIT_FOR,
  ENGINE_PATH,
  type HumanRequest,
  type LanguageSettings,
  type MeterEvent,
  type ModeName,
  type OperatorFlags,
  type PermissionSettings,
  type PolicyFacts,
  type ProgressEvent,
  type ToldWords,
} from '../../core/process-engine/values/index.ts';
import { type AnswerPolicy, nextMode } from '../../core/process-engine/rules/index.ts';
import { answerPolicyNamed, type CheckedPlan, checkedDefinition, type KeyedParts, NO_KEYED_PARTS, partKeysOf, type ProcessDefinition } from '../../core/process-engine/api/index.ts';
import { DEFAULT_PERMISSIONS } from '../../processes/spec-flow/rules/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { type ActionOutcome, ACTORS, AUTONOMY, logLines, modeSwitchLine, REQUEST_KIND, type SpecPlace, type SpecTraits } from '../../processes/spec-flow/values/index.ts';
import type { WaitingQuestion } from '../../run-stops/owner-waits.ts';
import type { ProgressSink, RunMeterSink } from '../../core/process-engine/io/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { NoteInbox } from '../../owner-prompts/actor-inbox.ts';
import { ownerCommand, type RunPlace } from '../../owner-prompts/owner-commands.ts';
import { RunActivity } from '../../run-progress/run-activity.ts';
import { decideStop, suspendLine, type Suspension } from '../../run-stops/named-stops.ts';
import type { TerminalHosts } from '../../adapters/terminal-panels/index.ts';
import type { SpecRunRecord } from '../../processes/spec-flow/operators/index.ts';
import type { LineRecorder } from '../../core/process-engine/storage/index.ts';
import { ExecutionScope, RecordedAppend } from '../../core/process-engine/runtime/index.ts';
import { SPEC_LOG } from './flow-record-port.ts';
import { liveAskRoundOpen } from './live-ask-round.ts';
import { OWNER_WORDS_DETAIL } from './owner-interrupt.ts';
import { runNote } from './run-note.ts';
import { type PendingPrompt, type RunEvent, type RunSnapshot, type RunStore, statusLine, type WrittenLine } from './run-store.ts';
import { errorText } from '../../lib/error-text/index.ts';
import type { ContextLimitPlace } from '../../actor-launch/launch-context-limit.ts';
import type { ClaudeAccounts } from '../../adapters/agent-accounts/index.ts';
import type { MastraAgentHost } from '../../adapters/model-agent/index.ts';
import { contextWhat, costText, ENDED } from '../../run-progress/progress-line.ts';
import { type ProgressRows, rowText } from '../../run-view/progress-rows.ts';
import type { LivenessRow } from '../../core/process-engine/io/index.ts';
import { transcriptEvents } from '../../adapters/coding-agent/index.ts';

function plainOutcome(outcome: ActionOutcome, line: (text: string) => string): ActionOutcome {
  if ('written' in outcome) return { written: line(outcome.written) };
  if ('refused' in outcome) return { refused: line(outcome.refused) };
  return { left: line(outcome.left) };
}

export type RunSshAgents = {
  start(owner: string, keyText: string): Promise<string>;
  stop(owner: string): Promise<void>;
  stopAll(): Promise<void>;
  stopStale(): Promise<string[]>;
};

export type RunHosts = (warn: (line: string) => void) => TerminalHosts;

export type RunControlDeps = {
  record: SpecRunRecord;
  store: RunStore;
  terminal: OwnerTerminal;
  processes: ActorProcesses;
  launchLog: LaunchLog;
  env: Environment;
  claudePath: string;
  actorServer: ActorServerFactory;
  permissionMinutes: number;
  stallMinutes: number;
  taskMinutes: number;
  today: () => string;
  sshAgents: RunSshAgents;
  sshKey: (name: string) => Promise<string>;
  policy: LaunchPolicy;
  progress: ProgressSink;
  hosts: RunHosts;
  languages: LanguageSettings;
  redactor: Redactor;
  now: () => Date;
  operators: OperatorFlags;
  contextLimit?: ContextLimitPlace | undefined;
  meter?: RunMeterSink | undefined;
  waitFor?: readonly string[] | undefined;
  rows?: ProgressRows | undefined;
  accounts?: ClaudeAccounts | undefined;
  mastraAgent?: MastraAgentHost | undefined;
  checkModelInput?: boolean | undefined;
  permissions?: PermissionSettings | undefined;
  uid?: number | undefined;
  definition?: SpecFlowDefinition | undefined;
  keyedParts?: KeyedParts | undefined;
};

type SpecFlowDefinition = ProcessDefinition<SpecPlace, SpecTraits>;

const HUMAN_ANSWERS: Answerer = { kind: 'human' };

type LeftQuestions = { readonly suspension: Suspension; readonly result: AskOwnerResult };

export class RunControl implements LaunchRun, RunPlace {
  readonly specId: string;
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly taskMinutes: number;
  readonly sshAgents: RunSshAgents;
  readonly policy: LaunchPolicy;
  readonly actorServer: ActorServerFactory;
  readonly redactor: Redactor;
  readonly stallTimers = new Map<string, StallTimer>();
  readonly contextLimit: ContextLimitPlace | undefined;
  readonly accounts: ClaudeAccounts | undefined;
  readonly mastraAgent: MastraAgentHost | undefined;
  readonly checkModelInput: boolean;
  readonly operators: OperatorFlags;
  readonly browsers = new Set<{ close(): Promise<void> }>();
  readonly agentAborts = new Set<AbortController>();
  readonly interrupts = new Map<string, () => void>();
  readonly promptQueue: PromptQueue;
  readonly queue: PermissionAsker;
  readonly own: SpecRunRecord;
  readonly inbox: NoteInbox;
  observation: RunObservation | undefined;
  readonly #deps: RunControlDeps;
  readonly #scope: ExecutionScope<RunSnapshot>;
  readonly #recorded: RecordedAppend<WrittenLine>;
  readonly #grants = new Set<string>();
  readonly #pending: PendingPrompt[] = [];
  readonly #writes = new Map<string, Promise<void>[]>();
  #first: Suspension | undefined;
  #suspending: Promise<void> | undefined;
  #hangingUp = false;
  readonly #hangupClock = new SystemClock();
  #hostsOpened = false;
  #hostCalls: Promise<void> = Promise.resolve();
  readonly #activity: RunActivity;
  readonly #hosts: TerminalHosts;
  readonly #openSessions = new Set<string>();
  readonly #highestMode: ModeName;
  #mode: ModeName;

  constructor(deps: RunControlDeps, opened: RunSnapshot | ExecutionScope<RunSnapshot>) {
    this.#deps = deps;
    this.#scope = opened instanceof ExecutionScope ? opened : new ExecutionScope(opened, (snapshot) => deps.store.put(snapshot));
    this.specId = this.#scope.state.specId;
    this.#recorded = new RecordedAppend<WrittenLine>({
      lines: {
        claim: (note, line) => {
          const written = { note, line };
          this.apply({ kind: 'element-added', field: 'writtenLines', element: written });
          return written;
        },
        withdraw: (written) => {
          this.apply({ kind: 'element-removed', field: 'writtenLines', element: written });
        },
      },
      save: (line) => this.#saveRecord(line),
    });
    this.processes = deps.processes;
    this.launchLog = deps.launchLog;
    this.env = deps.env;
    this.claudePath = deps.claudePath;
    this.stallMinutes = deps.stallMinutes;
    this.taskMinutes = deps.taskMinutes;
    this.sshAgents = deps.sshAgents;
    this.policy = deps.policy;
    this.actorServer = deps.actorServer;
    this.redactor = deps.redactor;
    this.contextLimit = deps.contextLimit;
    this.accounts = deps.accounts;
    this.mastraAgent = deps.mastraAgent;
    this.checkModelInput = deps.checkModelInput ?? false;
    this.operators = deps.operators;
    this.promptQueue = new PromptQueue({
      terminal: deps.terminal,
      permissionMinutes: deps.permissionMinutes,
      onWait: (prompt) => this.stallTimers.get(prompt.owner)?.pause(),
      onAnswer: (prompt) => this.stallTimers.get(prompt.owner)?.resume(),
      onShow: () => deps.progress.hold(),
      onHide: () => deps.progress.release(),
    });
    this.queue = { askPermission: (owner, permission) => this.#askPermission(owner, permission) };
    this.own = this.#ownRecord(deps.record);
    this.#activity = new RunActivity(() => this.#now(), deps.redactor);
    this.#hosts = deps.hosts((line) => this.notice(line));
    this.inbox = new NoteInbox({
      notes: { noteLog: (note, line) => this.own.noteLog(note, line), noteText: (note) => deps.record.noteText(note) },
      noteOf: (owner) => this.snapshot.sessions[owner]?.noteActor ?? owner,
      told: (told) => this.#progress(told.actor, `told, waiting: ${told.words}`),
    });
    const permissions = deps.permissions ?? DEFAULT_PERMISSIONS;
    this.#mode = permissions.start;
    this.#highestMode = permissions.highest;
    if (deps.terminal.present) deps.terminal.listen?.((line) => this.#ownerLineCaught(line));
    deps.terminal.control?.({ interrupt: (owner) => this.interrupt(owner), switchMode: () => this.switchMode() });
    deps.terminal.showMode?.(this.#mode);
  }

  permissionMode(): ModeName {
    return this.#mode;
  }

  switchMode(): string {
    this.#mode = nextMode(this.definition.permissions, this.#mode, this.#highestMode, { uid: this.#deps.uid ?? process.getuid?.() });
    const line = modeSwitchLine(this.#mode);
    this.notice(line);
    this.#deps.terminal.showMode?.(this.#mode);
    return line;
  }

  interrupt(owner: string): string {
    const owners = [...this.interrupts.keys()].filter((working) => working === owner || this.#viewOwner(working) === owner);
    if (owners.length === 0) return `${owner} is not working now`;
    for (const working of owners) {
      this.promptQueue.withdraw(working);
      this.interrupts.get(working)?.();
    }
    return `interrupting ${owners.join(', ')}`;
  }

  sshKey(name: string): Promise<string> {
    return this.#deps.sshKey(name);
  }

  #now(): Date {
    return this.#deps.now();
  }

  #progress(owner: string, what: string): void {
    const session = this.snapshot.sessions[owner];
    const event: ProgressEvent = {
      at: this.#now(),
      specId: this.specId,
      actor: session?.noteActor ?? owner,
      step: this.snapshot.step,
      what,
    };
    if (session?.role === 'slice') event.slice = owner;
    this.#deps.progress.event(event);
  }

  notice(what: string): void {
    this.#progress(this.snapshot.actor || 'run', what);
  }

  async #ownerLine(line: string): Promise<void> {
    for (const shown of await ownerCommand(line, this)) this.#deps.terminal.print?.(shown);
  }

  #ownerLineCaught(line: string): void {
    this.#ownerLine(line).catch((error: unknown) => {
      this.#deps.terminal.print?.(`words not handled: ${errorText(error)}`);
    });
  }

  get definition(): SpecFlowDefinition {
    return this.#deps.definition ?? specFlow;
  }

  get keyedParts(): KeyedParts {
    return this.#deps.keyedParts ?? NO_KEYED_PARTS;
  }

  checkedPlan(): CheckedPlan | undefined {
    const result = checkedDefinition(this.definition, partKeysOf(this.keyedParts));
    return result.kind === 'checked' ? result.plan : undefined;
  }

  get answerPolicy(): AnswerPolicy<SpecPlace, SpecTraits> {
    const name = this.snapshot.autonomy ?? (this.snapshot.auto ? AUTONOMY.auto : AUTONOMY.noauto);
    const chosen = answerPolicyNamed(this.definition, name);
    if (chosen.kind === 'refused') throw new Error(chosen.reason);
    return chosen.policy;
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

  get terminal(): OwnerTerminal {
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

  writing<T>(note: string, write: (recorder: LineRecorder) => Promise<T>): Promise<T> {
    return this.#recorded.append(note, write);
  }

  async #saveRecord(line: string): Promise<void> {
    try {
      await this.save();
    } catch (error) {
      this.notice(`record of a line not saved: ${line}: ${errorText(error)}`);
    }
  }

  wrote(actor: string, line: string): void {
    this.#progress(actor, `log: ${line}`);
  }

  sessionStarted(owner: string, sessionId: string): void {
    const known = this.snapshot.sessions[owner];
    this.apply({ kind: 'entry-set', field: 'sessions', key: owner, entry: { role: 'actor', noteActor: owner, ...known, sessionId } });
    if (known?.role === 'slice' && known.sessionId !== sessionId) {
      this.#written(owner, this.own.noteLog(known.noteActor, `slice started: ${owner}: worktree ${known.worktree ?? ''}, session ${sessionId}`));
    }
    this.#activity.started(owner, this.#pids());
    this.#openSessions.add(owner);
    this.#progress(owner, `started: session ${sessionId}`);
    this.#written(owner, this.#showStep(owner), this.#requeueWords(owner), this.save());
  }

  #written(owner: string, ...writes: Promise<void>[]): void {
    this.#writes.set(owner, [...(this.#writes.get(owner) ?? []), ...writes]);
  }

  #showStep(owner: string): Promise<void> {
    const hosts = this.#hosts;
    const session = this.snapshot.sessions[owner];
    const place = { specId: this.specId, actor: session?.noteActor ?? owner, step: this.snapshot.step };
    const agent = session?.role === 'slice' ? { ...place, slice: owner } : place;
    const opening = !this.#hostsOpened;
    this.#hostsOpened = true;
    this.#hostCalls = this.#hostCalls.then(async () => {
      if (opening) await hosts.runOpened(this.specId);
      await hosts.stepStarted(place);
      await hosts.agentStarted?.(agent);
    });
    return this.#hostCalls;
  }

  stopAgents(): void {
    for (const abort of this.agentAborts) abort.abort();
  }

  sessionClosed(owner: string): void {
    if (!this.#openSessions.delete(owner)) return;
    this.#progress(owner, `${ENDED}${costText(undefined)}`);
  }

  observeMeter(event: MeterEvent): void {
    this.#progress(event.owner, contextWhat(event));
    this.#deps.meter?.({ ...event, specId: this.specId });
  }

  async #requeueWords(owner: string): Promise<void> {
    try {
      await this.inbox.requeue(owner);
    } catch (error) {
      this.#progress(owner, `told words not read: ${errorText(error)}`);
    }
  }

  #pids(): number[] {
    return this.processes.children().map((child) => child.pid);
  }

  #viewOwner(owner: string): string {
    const session = this.snapshot.sessions[owner];
    return session?.role === 'slice' ? owner : (session?.noteActor ?? owner);
  }

  #showTranscript(owner: string, event: StreamEvent): void {
    const { terminal } = this.#deps;
    if (!terminal.transcript) return;
    for (const shown of transcriptEvents(this.#viewOwner(owner), event, this.redactor)) terminal.transcript(shown);
  }

  observeStream(owner: string, event: StreamEvent): void {
    this.#showTranscript(owner, event);
    const compacted = compactedLine(event);
    const shown = [...this.#activity.streamed(owner, event), ...(compacted === undefined ? [] : [compacted])];
    for (const what of shown) {
      if (what.startsWith(ENDED)) this.#openSessions.delete(owner);
      this.#progress(owner, what);
    }
  }

  statusLines(): string[] {
    const sessions = Object.entries(this.snapshot.sessions).map(([owner, session]) => ({ owner, ...session }));
    const lines = this.#activity.lines({
      head: statusLine(this.snapshot),
      sessions,
      stallLeft: this.#stallLeft(),
      pids: this.#pids(),
    });
    const now = this.#now();
    return [...lines, ...(this.#deps.rows?.rows() ?? []).map((row) => rowText(row, now))];
  }

  working(): string[] {
    return [...this.stallTimers.keys()];
  }

  liveness(): LivenessRow[] {
    return [...this.stallTimers.entries()].map(([owner, timer]) => {
      const lastActivity = this.#activity.lastAt(owner);
      const left = timer.left();
      return {
        specId: this.specId,
        owner,
        step: this.snapshot.step,
        ...(lastActivity === undefined ? {} : { lastActivity }),
        ...(left === undefined ? {} : { stallSecondsLeft: Math.round(left / 1000) }),
      };
    });
  }

  #stallLeft(): Map<string, number> {
    const left = new Map<string, number>();
    for (const [owner, timer] of this.stallTimers) {
      const ms = timer.left();
      if (ms !== undefined) left.set(owner, ms);
    }
    return left;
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
      return session?.role === 'slice' && session.noteActor === actor;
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
    if (decision.kind === 'suspend' && name === 'postmortem-actions' && entry !== undefined) this.apply({ kind: 'fields-set', fields: { postmortemEntry: entry } });
    if (decision.kind === 'suspend') await this.suspend(noteActor, decision.suspension);
    if (decision.kind === 'listed') await this.own.noteLog(noteActor, decision.logLine);
    return decision.reply;
  }

  async askOwner(asker: PromptOwner, noteActor: string, questions: AskedQuestion[]): Promise<AskOwnerResult> {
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
      if (this.operators.humanGate === ENGINE_PATH) return await this.#questionsGate(input);
      return await askOwner(input);
    } finally {
      if (!this.#first) {
        this.#pending.splice(this.#pending.indexOf(pending), 1);
        this.apply({ kind: 'fields-set', fields: { openQuestions: [] } });
      }
    }
  }

  #questionsGate(input: AskOwnerInput): Promise<AskOwnerResult> {
    return new HumanGate<AskOwnerResult, AskOwnerResult, LeftQuestions>('turn-questions', {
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
      detail: `${permission.tool}: ${permission.inputText} (input ${permission.inputHash}, session ${owner.sessionId})`,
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

  hangupSteps(exit: HangupExit, decided?: HangupDecided): HangupSteps<QueueSuspension> {
    return {
      queue: this.promptQueue,
      ...(decided ? { decided } : {}),
      endChildren: async () => {
        this.#hangingUp = true;
        this.processes.refuseSpawns();
        this.stopAgents();
        await Promise.allSettled([...this.browsers].map((browser) => browser.close()));
        await this.processes.endAll();
        await this.sshAgents.stopAll();
      },
      writeSuspend: async (suspension: QueueSuspension) => {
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
      },
      writeInterrupted: async (signal: HangupSignal) => {
        this.apply({ kind: 'fields-set', fields: { status: 'interrupted' } });
        await this.own.noteLog(await runNote(this.record, this.snapshot.actor), `run interrupted: ${signal}`);
        await this.save();
      },
      exit,
      clock: this.#hangupClock,
    };
  }
}
