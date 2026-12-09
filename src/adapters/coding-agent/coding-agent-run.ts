import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { ClaudeSDKAgent } from '@mastra/claude';
import type { CallLists } from './launch-callbacks.ts';
import { type HandOffGuard, handedOff, type TakingInbox, writeHandOff } from '../../core/process-engine/operators/index.ts';
import type { ToolServerContext, ToolServerFactory as ServerFactory, TurnHost } from '../../core/process-engine/io/index.ts';
import type { ModeName } from '../../core/process-engine/values/index.ts';
import { type ActorStep, HAND_OFF_FORM, type Suspension, type TurnLaunch } from '../../processes/spec-flow/values/index.ts';
import type { LaunchPolicy, PermissionGateRun } from '../../processes/spec-flow/io/index.ts';
import type { Environment } from '../../lib/child-environment/index.ts';
import type { RecordedWrite } from '../../core/process-engine/storage/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { ClaudeAccount } from '../../machine-upkeep/agent-accounts/agent-accounts.port.ts';
import type { ActorProcesses } from './actor-processes.ts';
import type { StreamEvent } from './actor-stream.ts';
import type { LaunchLog, StallTimer } from './step-watch.ts';
import type { LimitedRun } from './launch-context-limit.ts';

export type ActorServerFactory = ServerFactory<McpServerConfig>;

type SdkTracing = NonNullable<Parameters<ClaudeSDKAgent['generate']>[1]>['tracingContext'];

export type RunObservation = {
  mastra: Parameters<ClaudeSDKAgent['__registerMastra']>[0];
  tracingContext: SdkTracing;
};

export type ActorSshAgentStarter = {
  start(owner: string, keyText: string): Promise<string>;
  stop(owner: string): Promise<void>;
};

export type CodingAgentAccounts = {
  choose(name: string): ClaudeAccount | { refused: string };
  deniedReads(account: ClaudeAccount): string[];
  configFolder(account: ClaudeAccount | undefined): string | undefined;
};

export interface CodingAgentRun extends PermissionGateRun, LimitedRun {
  readonly specId: string;
  readonly answerPolicy: { readonly traits: unknown };
  readonly processes: ActorProcesses;
  readonly launchLog: LaunchLog;
  readonly env: Environment;
  readonly claudePath: string;
  readonly stallMinutes: number;
  readonly actorServer: ActorServerFactory;
  readonly redactor: Redactor;
  readonly stallTimers: Map<string, StallTimer>;
  readonly observation?: RunObservation | undefined;
  readonly policy: LaunchPolicy<McpServerConfig>;
  readonly inbox: TakingInbox;
  readonly taskMinutes: number;
  readonly sshAgents: ActorSshAgentStarter;
  readonly accounts: CodingAgentAccounts;
  readonly browsers?: Set<{ close(): Promise<void> }> | undefined;
  readonly checkModelInput?: boolean | undefined;
  readonly interrupts?: Map<string, () => void> | undefined;
  readonly definition: CallLists;
  permissionMode?(): ModeName;
  sshKey(name: string): Promise<string>;
  observeStream(owner: string, event: StreamEvent): void;
  suspended(): Suspension | undefined;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
}

export type CodingStep = ActorStep<SdkTracing>;

export type CodingTurnLaunch = TurnLaunch<CodingAgentRun, SdkTracing>;

export type ServerContextRun = Pick<CodingAgentRun, 'specId' | 'answerPolicy' | 'redactor' | 'suspended' | 'writing' | 'wrote'>;

type ServerContextStep = Pick<ActorStep, 'owner' | 'noteActor' | 'role' | 'step'>;

type GuardedLimit = { readonly guard: HandOffGuard };

function handOffWriter(run: ServerContextRun, step: ServerContextStep, limit: () => GuardedLimit | undefined): Pick<ToolServerContext, 'writeHandOff'> {
  if (step.role !== 'actor' && step.role !== 'slice') return {};
  return {
    writeHandOff: (text, notes) => handedOff(limit()?.guard, () => writeHandOff(notes, run.redactor, HAND_OFF_FORM, { document: step.noteActor, name: step.owner, text })),
  };
}

export function actorServerContext(
  run: ServerContextRun,
  host: Pick<TurnHost, 'askHuman' | 'stopRequested'>,
  step: ServerContextStep,
  cutShort: () => void,
  limit: () => GuardedLimit | undefined = () => undefined,
): ToolServerContext {
  return {
    subject: run.specId,
    stage: step.noteActor,
    role: step.role,
    step: step.step,
    traits: run.answerPolicy.traits,
    redactor: run.redactor,
    askHuman: async (questions) => {
      const result = await host.askHuman(questions);
      if (run.suspended()) cutShort();
      return result;
    },
    stop: async (name, line, entry) => {
      const reply = await host.stopRequested(name, line, entry);
      if (run.suspended()) cutShort();
      return reply;
    },
    writing: (actor, write) => run.writing(actor, write),
    wrote: (actor, line) => run.wrote(actor, line),
    ...handOffWriter(run, step, limit),
  };
}
