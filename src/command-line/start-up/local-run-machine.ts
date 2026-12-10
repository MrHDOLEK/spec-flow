import type { Environment } from '#lib/child-environment';
import { type Clock, SystemClock } from '#lib/clock';
import { alive } from '#lib/spawned-programs';
import type { Redactor } from '#lib/secret-redaction';
import {
  type HumanChannel,
  type KeyedParts,
  type LivenessRow,
  type MeterEvent,
  type MeterSink,
  type ModeName,
  NO_KEYED_PARTS,
  type PermissionSettings,
  type ProcessDefinition,
  type ProgressSink,
  type RecordedWrite,
} from '#engine/api';
import type { ExecutionScope } from '#engine/runtime';
import {
  type AgentShown,
  type LanguageSettings,
  type PermissionAsker,
  type RunControl,
  type RunMachine,
  type RunSnapshot,
  type RunSshAgents,
  type RunStore,
  type ShownSession,
  type SpecPlace,
  type SpecRunEngine,
  type SpecRunRecord,
  type SpecTraits,
  type StepShown,
  type Suspension,
  scopedRunControl,
} from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import type { RunLaunchPolicy } from './launch-planner.ts';
import type { LaunchRun } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type CodingAgentTypes = typeof import('#adapters/coding-agent');
type ActorProcesses = import('#adapters/coding-agent').ActorProcesses;
type ActorServerFactory = import('#adapters/coding-agent').ActorServerFactory;
type ContextLimitPlace = import('#adapters/coding-agent').ContextLimitPlace;
type LaunchLog = import('#adapters/coding-agent').LaunchLog;
type RunObservation = import('#adapters/coding-agent').RunObservation;
type StallTimer = InstanceType<CodingAgentTypes['StallTimer']>;
type RunActivity = InstanceType<CodingAgentTypes['RunActivity']>;
type StreamEvent = import('#adapters/coding-agent').StreamEvent;
type ClaudeAccounts = import('#adapters/agent-accounts').ClaudeAccounts;
type LaunchAccounts = import('#adapters/agent-accounts').LaunchAccounts;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;
type ProgressRows = import('#adapters/progress-log-file').ProgressRows;
type TerminalHosts = import('#adapters/terminal-panels').TerminalHosts;

export type MachineAdapters = Pick<WiringAdapters, 'codingAgent' | 'agentAccounts' | 'progressLogFile' | 'traceExport'>;

export type LocalRunEngine = SpecRunEngine<LocalRunMachine, RunObservation['tracingContext']>;

export type LocalRunControl = RunControl<LocalRunMachine>;

export type RunHosts = (warn: (line: string) => void) => TerminalHosts;

export type LocalRunDeps = {
  record: SpecRunRecord;
  store: RunStore;
  terminal: HumanChannel;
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
  policy: RunLaunchPolicy;
  progress: ProgressSink;
  hosts: RunHosts;
  languages: LanguageSettings;
  redactor: Redactor;
  clock?: Clock | undefined;
  contextLimit?: ContextLimitPlace | undefined;
  meter?: MeterSink | undefined;
  waitFor?: readonly string[] | undefined;
  rows?: ProgressRows | undefined;
  accounts?: ClaudeAccounts | undefined;
  mastraAgent?: MastraAgentHost | undefined;
  checkModelInput?: boolean | undefined;
  permissions?: PermissionSettings | undefined;
  uid?: number | undefined;
  definition?: ProcessDefinition<SpecPlace, SpecTraits> | undefined;
  keyedParts?: KeyedParts | undefined;
  adapters: MachineAdapters;
};

function isRunObservation(value: unknown): value is RunObservation {
  return typeof value === 'object' && value !== null && 'mastra' in value && 'tracingContext' in value;
}

export function localRunControl(deps: LocalRunDeps, opened: RunSnapshot | ExecutionScope<RunSnapshot>): LocalRunControl {
  const definition = deps.definition ?? specFlow;
  return scopedRunControl<LocalRunMachine>(
    {
      record: deps.record,
      terminal: deps.terminal,
      permissionMinutes: deps.permissionMinutes,
      today: deps.today,
      progress: deps.progress,
      languages: deps.languages,
      redactor: deps.redactor,
      clock: deps.clock ?? new SystemClock(),
      ownPid: process.pid,
      alive,
      uid: deps.uid ?? process.getuid?.(),
      meter: deps.meter,
      waitFor: deps.waitFor,
      permissions: deps.permissions,
      definition,
      keyedParts: deps.keyedParts ?? NO_KEYED_PARTS,
      save: (snapshot) => deps.store.save(snapshot),
      machine: (control) => new LocalRunMachine(deps, control, definition),
    },
    opened,
  );
}

export class LocalRunMachine implements RunMachine, LaunchRun {
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly taskMinutes: number;
  readonly sshAgents: RunSshAgents;
  readonly policy: RunLaunchPolicy;
  readonly actorServer: ActorServerFactory;
  readonly stallTimers = new Map<string, StallTimer>();
  readonly contextLimit: ContextLimitPlace | undefined;
  readonly accounts: LaunchAccounts;
  readonly mastraAgent: MastraAgentHost | undefined;
  readonly checkModelInput: boolean;
  readonly browsers = new Set<{ close(): Promise<void> }>();
  readonly definition: ProcessDefinition<SpecPlace, SpecTraits>;
  observation: RunObservation | undefined;
  readonly #control: LocalRunControl;
  readonly #sshKey: (name: string) => Promise<string>;
  readonly #activity: RunActivity;
  readonly #hosts: TerminalHosts;
  readonly #rows: ProgressRows | undefined;
  readonly #adapters: MachineAdapters;

  constructor(deps: LocalRunDeps, control: LocalRunControl, definition: ProcessDefinition<SpecPlace, SpecTraits>) {
    this.#control = control;
    this.#adapters = deps.adapters;
    this.definition = definition;
    this.processes = deps.processes;
    this.launchLog = deps.launchLog;
    this.env = deps.env;
    this.claudePath = deps.claudePath;
    this.stallMinutes = deps.stallMinutes;
    this.taskMinutes = deps.taskMinutes;
    this.sshAgents = deps.sshAgents;
    this.policy = deps.policy;
    this.actorServer = deps.actorServer;
    this.contextLimit = deps.contextLimit;
    this.accounts = deps.adapters.agentAccounts.launchAccounts(deps.accounts, { home: deps.policy.home, defaultHome: deps.policy.claudeHome });
    this.mastraAgent = deps.mastraAgent;
    this.checkModelInput = deps.checkModelInput ?? false;
    this.#sshKey = deps.sshKey;
    this.#rows = deps.rows;
    this.#activity = new deps.adapters.codingAgent.RunActivity(() => control.now(), deps.redactor);
    this.#hosts = deps.hosts((line) => control.notice(line));
  }

  get specId(): string {
    return this.#control.specId;
  }

  get redactor(): Redactor {
    return this.#control.redactor;
  }

  get answerPolicy(): LocalRunControl['answerPolicy'] {
    return this.#control.answerPolicy;
  }

  get inbox(): LocalRunControl['inbox'] {
    return this.#control.inbox;
  }

  get queue(): PermissionAsker {
    return this.#control.queue;
  }

  get writing(): RecordedWrite {
    return this.#control.writing;
  }

  get interrupts(): Map<string, () => void> {
    return this.#control.interrupts;
  }

  get agentAborts(): Set<AbortController> {
    return this.#control.agentAborts;
  }

  permissionMode(): ModeName {
    return this.#control.permissionMode();
  }

  suspended(): Suspension | undefined {
    return this.#control.suspended();
  }

  suspend(noteActor: string, suspension: Suspension): Promise<void> {
    return this.#control.suspend(noteActor, suspension);
  }

  noteLog(noteActor: string, line: string): Promise<void> {
    return this.#control.noteLog(noteActor, line);
  }

  takeGrant(sessionId: string, inputHash: string): boolean {
    return this.#control.takeGrant(sessionId, inputHash);
  }

  wrote(actor: string, line: string): void {
    this.#control.wrote(actor, line);
  }

  observeMeter(event: MeterEvent): void {
    this.#control.observeMeter(event);
  }

  sshKey(name: string): Promise<string> {
    return this.#sshKey(name);
  }

  stallTimer(stalled: (suspension: Suspension) => void): StallTimer {
    const { StallTimer: Timer, stalledSuspension } = this.#adapters.codingAgent;
    return new Timer(this.stallMinutes, (lastToolCall) => stalled(stalledSuspension(lastToolCall)), this.#control.redactor, this.taskMinutes);
  }

  profileEnvironment(names: readonly string[]): Environment {
    return this.#adapters.codingAgent.actorEnvironment(this.env, this.#control.specId, { names });
  }

  observeStream(owner: string, event: StreamEvent): void {
    const control = this.#control;
    const { terminal } = control;
    const { compactedLine, transcriptEvents } = this.#adapters.codingAgent;
    if (terminal.transcript) for (const shown of transcriptEvents(control.viewOwner(owner), event, control.redactor)) terminal.transcript(shown);
    const compacted = compactedLine(event);
    for (const what of [...this.#activity.streamed(owner, event), ...(compacted === undefined ? [] : [compacted])]) control.streamed(owner, what);
  }

  costed(event: StreamEvent): void {
    this.#activity.costed(event);
  }

  observe(observation: unknown): void {
    if (isRunObservation(observation)) this.observation = observation;
  }

  async inPhase<T>(name: string, work: () => Promise<T>): Promise<T> {
    const outer = this.observation;
    const span = this.#adapters.traceExport.genericChildSpan(outer?.tracingContext?.currentSpan, name);
    if (!outer || !span) return work();
    this.observation = { ...outer, tracingContext: { currentSpan: span } };
    try {
      return await work();
    } finally {
      span.end();
      this.observation = outer;
    }
  }

  contextRead(subjectKey: string, actor: string, origins: readonly string[]): void {
    this.launchLog.contextRead(subjectKey, actor, [...origins]);
  }

  stallPaused(owner: string): void {
    this.stallTimers.get(owner)?.pause();
  }

  stallResumed(owner: string): void {
    this.stallTimers.get(owner)?.resume();
  }

  activityStarted(owner: string): void {
    this.#activity.started(owner, this.#pids());
  }

  async nameShown(text: string): Promise<void> {
    await this.#hosts.runNamed?.(text);
  }

  async stepShown(opening: boolean, place: StepShown, agent: AgentShown): Promise<boolean> {
    if (opening) await this.#hosts.runOpened(this.#control.specId);
    await this.#hosts.stepStarted(place);
    return (await this.#hosts.agentStarted?.(agent)) ?? false;
  }

  activityLines(head: string, sessions: readonly ShownSession[]): string[] {
    const lines = this.#activity.lines({ head, sessions: [...sessions], stallLeft: this.#stallLeft(), pids: this.#pids() });
    const now = this.#control.now();
    const { rowText } = this.#adapters.progressLogFile;
    return [...lines, ...(this.#rows?.rows() ?? []).map((row) => rowText(row, now))];
  }

  refuseSpawns(): void {
    this.processes.refuseSpawns();
  }

  async endChildren(): Promise<void> {
    await Promise.all([this.#hosts.runClosed?.(), this.#endChildSteps()]);
  }

  async release(): Promise<void> {
    await Promise.all([this.#hosts.runClosed?.(), this.#releaseSteps()]);
  }

  working(): string[] {
    return [...this.stallTimers.keys()];
  }

  liveness(): LivenessRow[] {
    return [...this.stallTimers.entries()].map(([owner, timer]) => {
      const lastActivity = this.#activity.lastAt(owner);
      const left = timer.left();
      return {
        subject: this.#control.specId,
        agentKey: owner,
        step: this.#control.snapshot.step,
        ...(lastActivity === undefined ? {} : { lastActivity }),
        ...(left === undefined ? {} : { stallSecondsLeft: Math.round(left / 1000) }),
      };
    });
  }

  async #endChildSteps(): Promise<void> {
    await Promise.allSettled([...this.browsers].map((browser) => browser.close()));
    await this.processes.endAll();
    await this.sshAgents.stopAll();
  }

  async #releaseSteps(): Promise<void> {
    await this.processes.endAll();
    await this.sshAgents.stopAll();
    this.policy.removeTmp(this.#control.specId);
  }

  #stallLeft(): Map<string, number> {
    const left = new Map<string, number>();
    for (const [owner, timer] of this.stallTimers) {
      const ms = timer.left();
      if (ms !== undefined) left.set(owner, ms);
    }
    return left;
  }

  #pids(): number[] {
    return this.processes.children().map((child) => child.pid);
  }
}
