import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import type { Mastra } from '@mastra/core';
import type { ClaudeSDKAgent } from '@mastra/claude';
import type { CallLists } from '../adapters/coding-agent/index.ts';
import { type LaunchPlan, type LaunchPolicy, launchPlan, type PlanInput, type ProfileStep } from '../actor-profiles/launch-plan.ts';
import type { TakingInbox } from '../actor-callbacks/told-words.ts';
import type { ActorServerContext, ActorServerFactory as ServerFactory } from '../core/process-engine/io/index.ts';
import type { ActorRole, AskedQuestion, AskOwnerResult, ContextLimitEnd, ModeName, SessionStart } from '../core/process-engine/values/index.ts';
import { writeHandOff } from '../core/process-engine/operators/index.ts';
import { HAND_OFF_FORM } from '../processes/spec-flow/values/index.ts';
import { actorSystemPrompt } from '../actor-prompts/system-prompt.ts';
import type { Suspension } from '../run-stops/named-stops.ts';
import type { Environment } from '../lib/child-environment/index.ts';
import type { RecordedWrite } from '../core/process-engine/storage/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import type { ClaudeAccounts } from '../adapters/agent-accounts/index.ts';
import type { MastraAgentHost } from '../adapters/model-agent/index.ts';
import type { ActorProcesses, LaunchLog, StallTimer, StreamEvent } from '../adapters/coding-agent/index.ts';
import type { PermissionGateRun } from '../actor-callbacks/owner-permission.ts';
import { errorText } from '../lib/error-text/index.ts';
import type { LaunchLimit, LimitedRun } from './launch-context-limit.ts';

export type { ActorServerContext } from '../core/process-engine/io/index.ts';
export type { ActorRole } from '../core/process-engine/values/index.ts';

export type ActorServerFactory = ServerFactory<McpServerConfig>;

export type RunObservation = {
  mastra: Mastra;
  tracingContext: NonNullable<Parameters<ClaudeSDKAgent['generate']>[1]>['tracingContext'];
};

export type ActorSshAgentStarter = {
  start(owner: string, keyText: string): Promise<string>;
  stop(owner: string): Promise<void>;
};

export interface LaunchRun extends PermissionGateRun, LimitedRun {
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
  readonly policy: LaunchPolicy;
  readonly inbox: TakingInbox;
  readonly taskMinutes: number;
  readonly sshAgents: ActorSshAgentStarter;
  readonly accounts?: ClaudeAccounts | undefined;
  readonly mastraAgent?: MastraAgentHost | undefined;
  readonly browsers?: Set<{ close(): Promise<void> }> | undefined;
  readonly agentAborts?: Set<AbortController> | undefined;
  readonly checkModelInput?: boolean | undefined;
  readonly interrupts?: Map<string, () => void> | undefined;
  readonly definition?: CallLists | undefined;
  permissionMode?(): ModeName;
  sshKey(name: string): Promise<string>;
  observeStream(owner: string, event: StreamEvent): void;
  suspended(): Suspension | undefined;
  askOwner(asker: { owner: string; sessionId: string }, noteActor: string, questions: AskedQuestion[]): Promise<AskOwnerResult>;
  stopRequested(noteActor: string, name: string, line: string, entry?: string): Promise<string>;
  writing: RecordedWrite;
  wrote(actor: string, line: string): void;
  sessionStarted(owner: string, sessionId: string): void;
}

export type ActorStep = {
  owner: string;
  noteActor: string;
  role: ActorRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  contextStart?: SessionStart;
  tracingContext?: RunObservation['tracingContext'];
};

export type ActorOutcome =
  | { kind: 'ended'; sessionId: string; text: string; contextLimit?: ContextLimitEnd }
  | { kind: 'suspended'; sessionId: string; suspension: Suspension; text: string }
  | { kind: 'failed'; sessionId: string; reason: string }
  | { kind: 'interrupted'; sessionId: string; text: string };

export const REVIEWED_ACTORS: ReadonlySet<string> = new Set(['developer', 'qa']);

export function reviewsBuilder(step: Pick<ActorStep, 'role' | 'noteActor'>): boolean {
  return step.role === 'critic' && REVIEWED_ACTORS.has(step.noteActor);
}

function handOffWriter(run: LaunchRun, step: ActorStep, limit: () => LaunchLimit | undefined): Pick<ActorServerContext, 'writeHandOff'> {
  if (step.role !== 'actor' && step.role !== 'slice') return {};
  return {
    writeHandOff: async (text, notes) => {
      const reply = await writeHandOff(notes, run.redactor, HAND_OFF_FORM, { document: step.noteActor, name: step.owner, text });
      if (reply === 'ok') limit()?.guard.wrote();
      return reply;
    },
  };
}

export function actorServerContext(
  run: LaunchRun,
  step: ActorStep,
  sessionId: () => string,
  cutShort: () => void,
  limit: () => LaunchLimit | undefined = () => undefined,
): ActorServerContext {
  return {
    specId: run.specId,
    actor: step.noteActor,
    role: step.role,
    step: step.step,
    traits: run.answerPolicy.traits,
    redactor: run.redactor,
    askOwner: async (questions) => {
      const result = await run.askOwner({ owner: step.owner, sessionId: sessionId() }, step.noteActor, questions);
      if (run.suspended()) cutShort();
      return result;
    },
    stop: async (name, line, entry) => {
      const reply = await run.stopRequested(step.noteActor, name, line, entry);
      if (run.suspended()) cutShort();
      return reply;
    },
    writing: (actor, write) => run.writing(actor, write),
    wrote: (actor, line) => run.wrote(actor, line),
    ...handOffWriter(run, step, limit),
  };
}

export function promptedPlan(policy: LaunchPolicy, step: ProfileStep, input: PlanInput): LaunchPlan | { refused: string } {
  const plan = launchPlan(policy, step, input);
  if ('refused' in plan) return plan;
  try {
    return { ...plan, options: { ...plan.options, systemPrompt: actorSystemPrompt(plan.profile, policy.languages) } };
  } catch (error) {
    return { refused: errorText(error) };
  }
}
