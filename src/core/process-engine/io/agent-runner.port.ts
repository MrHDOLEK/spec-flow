import type { ActorProfile, ActorRole, Runner, RunnerEvent } from '../values/index.ts';
export type RunnerStep = {
  owner: string;
  noteActor: string;
  role: ActorRole;
  step: string;
  cwd: string;
  prompt: string;
  resumeSession?: string;
  profile: ActorProfile;
};

export type RunnerOutcome =
  | { kind: 'ended'; sessionId: string; text: string }
  | { kind: 'suspended'; sessionId: string; stop: string; detail: string; text: string }
  | { kind: 'failed'; sessionId: string; reason: string };

export interface ActorRunner {
  readonly runner: Runner;
  run(step: RunnerStep, event: (event: RunnerEvent) => void, signal: AbortSignal): Promise<RunnerOutcome>;
}
