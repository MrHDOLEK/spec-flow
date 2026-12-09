import type { AgentProfile, TurnRole, ContextLimitEnd, SessionStart } from '../../../core/process-engine/values/index.ts';
import type { Suspension } from './named-stops.ts';

export type ActorStep<Tracing = unknown> = {
  owner: string;
  noteActor: string;
  role: TurnRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  contextStart?: SessionStart;
  tracingContext?: Tracing;
};

export type ActorOutcome =
  | { kind: 'ended'; sessionId: string; text: string; contextLimit?: ContextLimitEnd }
  | { kind: 'suspended'; sessionId: string; suspension: Suspension; text: string }
  | { kind: 'failed'; sessionId: string; reason: string }
  | { kind: 'interrupted'; sessionId: string; text: string };

export type TurnLaunch<Run, Tracing = unknown> = {
  readonly run: Run;
  readonly step: ActorStep<Tracing>;
  readonly profile: AgentProfile;
  ended(outcome: ActorOutcome): void;
};

export type StepRequest = { readonly cwd: string; readonly prompt: string; readonly start: SessionStart; readonly session?: string | undefined };

export function launchedStep<Tracing>(launch: { readonly step: ActorStep<Tracing> }, request: StepRequest): ActorStep<Tracing> {
  const placed: ActorStep<Tracing> = { ...launch.step, cwd: request.cwd, prompt: request.prompt };
  const session = request.start === 'fresh' ? undefined : request.session;
  if (session === placed.resumeSession) return placed;
  const { resumeSession: _resumeSession, ...unresumed } = placed;
  return session === undefined ? unresumed : { ...placed, resumeSession: session };
}

export const REVIEWED_ACTORS: ReadonlySet<string> = new Set(['developer', 'qa']);

export function reviewsBuilder(step: Pick<ActorStep, 'role' | 'noteActor'>): boolean {
  return step.role === 'critic' && REVIEWED_ACTORS.has(step.noteActor);
}
