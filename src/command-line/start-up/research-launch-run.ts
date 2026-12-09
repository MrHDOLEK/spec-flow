import { join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import type { Redactor } from '#lib/secret-redaction';
import type { AgentOperation, ModeName, ProcessEntryParts, RecordedWrite, ShownPermission } from '#engine/api';
import { FLOW_SERVER_NAME, type PermissionAsker, type RunSshAgents, type Suspension } from '#processes/spec-flow/api';
import type { RunLaunchPolicy } from './launch-planner.ts';
import type { LaunchRun } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type CodingAgentTypes = typeof import('#adapters/coding-agent');
type ActorProcesses = import('#adapters/coding-agent').ActorProcesses;
type CallLists = import('#adapters/coding-agent').CallLists;
type ClaudeAccounts = import('#adapters/agent-accounts').ClaudeAccounts;
type LaunchAccounts = import('#adapters/agent-accounts').LaunchAccounts;
type LaunchLog = import('#adapters/coding-agent').LaunchLog;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;
type StallTimer = InstanceType<CodingAgentTypes['StallTimer']>;
type ToolServer = ReturnType<CodingAgentTypes['sdkToolServer']>;
type PermissionOutcome = Awaited<ReturnType<PermissionAsker['askPermission']>>;

export type ResearchRunAdapters = Pick<WiringAdapters, 'codingAgent' | 'agentAccounts' | 'keyAgent'>;

export type ResearchRunParts = {
  readonly key: string;
  readonly entry: Pick<ProcessEntryParts, 'human' | 'print' | 'signal' | 'stateFolder'>;
  readonly definition: CallLists;
  readonly mode: ModeName;
  readonly policy: RunLaunchPolicy;
  readonly env: Environment;
  readonly claudePath: string;
  readonly limits: { readonly stallMinutes: number; readonly taskMinutes: number; readonly permissionMinutes: number };
  readonly checkModelInput: boolean;
  readonly accounts: ClaudeAccounts;
  readonly mastraAgent: MastraAgentHost;
  readonly redactor: Redactor;
  readonly adapters: ResearchRunAdapters;
};

const NO_SSH_KEY = 'a research profile names no ssh key';

const LAUNCH_LOG = 'launch.log';

export class ResearchLaunchRun implements LaunchRun {
  readonly answerPolicy = { traits: undefined };
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly taskMinutes: number;
  readonly sshAgents: RunSshAgents;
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
  readonly queue: PermissionAsker;
  readonly #parts: ResearchRunParts;
  readonly #served = new Map<string, readonly AgentOperation[]>();
  #suspension: Suspension | undefined;

  constructor(parts: ResearchRunParts) {
    const { adapters, policy } = parts;
    this.#parts = parts;
    this.processes = new adapters.codingAgent.ActorProcesses();
    this.launchLog = new adapters.codingAgent.LaunchLog(join(parts.entry.stateFolder, LAUNCH_LOG), parts.redactor);
    this.env = parts.env;
    this.claudePath = parts.claudePath;
    this.stallMinutes = parts.limits.stallMinutes;
    this.taskMinutes = parts.limits.taskMinutes;
    this.sshAgents = new adapters.keyAgent.ActorSshAgents({ stateFolder: parts.entry.stateFolder, specId: parts.key });
    this.policy = policy;
    this.accounts = adapters.agentAccounts.launchAccounts(parts.accounts, { home: policy.home, defaultHome: policy.claudeHome });
    this.mastraAgent = parts.mastraAgent;
    this.checkModelInput = parts.checkModelInput;
    this.definition = parts.definition;
    this.redactor = parts.redactor;
    this.queue = { askPermission: (owner, permission) => this.#asked(owner.owner, permission) };
  }

  get specId(): string {
    return this.#parts.key;
  }

  serve(step: string, operations: readonly AgentOperation[]): void {
    this.#served.set(step, operations);
  }

  actorServer = (context: { readonly step: string }): ToolServer => this.#parts.adapters.codingAgent.sdkToolServer(FLOW_SERVER_NAME, this.#served.get(context.step) ?? []);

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
    this.#parts.entry.print(this.redactor.redact(`${noteActor}: ${line}`));
  }

  takeGrant(): boolean {
    return false;
  }

  writing: RecordedWrite = (_note, write) => write(async () => undefined);

  wrote(): void {}

  observeStream(): void {}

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
    await this.sshAgents.stopAll();
    this.policy.removeTmp(this.specId);
  }

  async #asked(owner: string, permission: ShownPermission): Promise<PermissionOutcome> {
    const { human, signal } = this.#parts.entry;
    if (!human.present) return { kind: 'away', reason: 'no-terminal' };
    try {
      return { kind: await human.allowOrDeny(permission, this.#parts.limits.permissionMinutes, signal, owner) };
    } catch {
      return signal.aborted ? { kind: 'withdrawn' } : { kind: 'away', reason: 'timeout' };
    }
  }
}
