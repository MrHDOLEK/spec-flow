import { join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import type { Redactor } from '#lib/secret-redaction';
import type { AgentOperation, MeterEvent, ModeName, RecordedWrite } from '#engine/api';
import { FLOW_SERVER_NAME, type PermissionAsker, type Suspension } from '#processes/spec-flow/api';
import type { RunLaunchPolicy } from './launch-planner.ts';
import type { LaunchRun } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type CodingAgentTypes = typeof import('#adapters/coding-agent');
type ActorProcesses = import('#adapters/coding-agent').ActorProcesses;
type ActorSshAgentStarter = import('#adapters/coding-agent').ActorSshAgentStarter;
type CallLists = import('#adapters/coding-agent').CallLists;
type ClaudeAccounts = import('#adapters/agent-accounts').ClaudeAccounts;
type LaunchAccounts = import('#adapters/agent-accounts').LaunchAccounts;
type LaunchLog = import('#adapters/coding-agent').LaunchLog;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;
type StallTimer = InstanceType<CodingAgentTypes['StallTimer']>;
type ToolServer = ReturnType<CodingAgentTypes['sdkToolServer']>;
type PermissionOutcome = Awaited<ReturnType<PermissionAsker['askPermission']>>;
type ContextLimitPlace = import('#adapters/coding-agent').ContextLimitPlace;
type RunObservation = import('#adapters/coding-agent').RunObservation;
type StreamEvent = import('#adapters/coding-agent').StreamEvent;

export type DeskMachine = {
  readonly contextLimit: ContextLimitPlace | undefined;
  readonly observation: RunObservation | undefined;
  costed(event: StreamEvent): void;
};

export type DeskRunAdapters = Pick<WiringAdapters, 'codingAgent' | 'agentAccounts'>;

export type DeskRunParts = {
  readonly specId: string;
  readonly print: (line: string) => void;
  readonly logged: (line: string) => void;
  readonly definition: CallLists;
  readonly mode: ModeName;
  readonly policy: RunLaunchPolicy;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly taskMinutes: number;
  readonly checkModelInput: boolean;
  readonly accounts: ClaudeAccounts;
  readonly mastraAgent: MastraAgentHost;
  readonly stateFolder: string;
  readonly redactor: Redactor;
  readonly machine: DeskMachine;
  readonly adapters: DeskRunAdapters;
};

const NO_SSH_KEY = 'the desk profile names no ssh key';

const LAUNCH_LOG = 'launch.log';

const DENIED: PermissionOutcome = { kind: 'deny' };

const NO_SSH_AGENTS: ActorSshAgentStarter = {
  start: () => Promise.reject(new Error(NO_SSH_KEY)),
  stop: async () => {},
};

export class DeskLaunchRun implements LaunchRun {
  readonly answerPolicy = { traits: undefined };
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly taskMinutes: number;
  readonly sshAgents = NO_SSH_AGENTS;
  readonly policy: RunLaunchPolicy;
  readonly stallTimers = new Map<string, StallTimer>();
  readonly accounts: LaunchAccounts;
  readonly mastraAgent: MastraAgentHost;
  readonly checkModelInput: boolean;
  readonly browsers = new Set<{ close(): Promise<void> }>();
  readonly interrupts = new Map<string, () => void>();
  readonly agentAborts = new Set<AbortController>();
  readonly definition: CallLists;
  readonly redactor: Redactor;
  readonly inbox = { take: () => [], delivered: async () => undefined };
  readonly queue: PermissionAsker = { askPermission: async () => DENIED };
  readonly #parts: DeskRunParts;
  readonly #noted = new Set<string>();
  #operations: readonly AgentOperation[] = [];
  #suspension: Suspension | undefined;

  constructor(parts: DeskRunParts) {
    const { adapters, policy } = parts;
    this.#parts = parts;
    this.processes = new adapters.codingAgent.ActorProcesses();
    this.launchLog = new adapters.codingAgent.LaunchLog(join(parts.stateFolder, LAUNCH_LOG), parts.redactor);
    this.env = parts.env;
    this.claudePath = parts.claudePath;
    this.stallMinutes = parts.stallMinutes;
    this.taskMinutes = parts.taskMinutes;
    this.policy = policy;
    this.accounts = adapters.agentAccounts.launchAccounts(parts.accounts, { home: policy.home, defaultHome: policy.claudeHome });
    this.mastraAgent = parts.mastraAgent;
    this.checkModelInput = parts.checkModelInput;
    this.definition = parts.definition;
    this.redactor = parts.redactor;
  }

  get specId(): string {
    return this.#parts.specId;
  }

  get contextLimit(): ContextLimitPlace | undefined {
    return this.#parts.machine.contextLimit;
  }

  get observation(): RunObservation | undefined {
    return this.#parts.machine.observation;
  }

  serve(operations: readonly AgentOperation[]): void {
    this.#operations = operations;
  }

  actorServer = (): ToolServer => {
    this.#suspension = undefined;
    return this.#parts.adapters.codingAgent.sdkToolServer(FLOW_SERVER_NAME, this.#operations);
  };

  permissionMode(): ModeName {
    return this.#parts.mode;
  }

  suspended(): Suspension | undefined {
    return this.#suspension;
  }

  async suspend(noteActor: string, suspension: Suspension): Promise<void> {
    if (this.#suspension !== undefined) return;
    this.#suspension = suspension;
    await this.noteLog(noteActor, `${suspension.stop}: ${suspension.detail}`);
  }

  async noteLog(noteActor: string, line: string): Promise<void> {
    if (this.#noted.has(line)) return;
    this.#noted.add(line);
    this.#parts.print(this.redactor.redact(`${noteActor}: ${line}`));
    this.#parts.logged(line);
  }

  takeGrant(): boolean {
    return false;
  }

  writing: RecordedWrite = (_note, write) => write(async () => undefined);

  wrote(): void {}

  observeMeter(event: MeterEvent): void {
    this.#parts.logged(this.#parts.adapters.codingAgent.meterLine(event));
  }

  observeStream(_owner: string, event: StreamEvent): void {
    this.#parts.machine.costed(event);
    const ended = this.#parts.adapters.codingAgent.endedLine(event);
    if (ended !== undefined) this.#parts.logged(ended);
  }

  sshKey(): Promise<string> {
    return Promise.reject(new Error(NO_SSH_KEY));
  }

  stallTimer(stalled: (suspension: Suspension) => void): StallTimer {
    const { StallTimer: Timer, stalledSuspension } = this.#parts.adapters.codingAgent;
    return new Timer(this.stallMinutes, (lastToolCall) => stalled(stalledSuspension(lastToolCall)), this.redactor, this.taskMinutes);
  }

  profileEnvironment(names: readonly string[]): Environment {
    return this.#parts.adapters.codingAgent.actorEnvironment(this.env, this.specId, { names });
  }

  async release(): Promise<void> {
    await Promise.allSettled([...this.browsers].map((browser) => browser.close()));
    await this.processes.endAll();
  }
}
