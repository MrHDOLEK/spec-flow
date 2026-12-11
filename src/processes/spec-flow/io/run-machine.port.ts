import type { LivenessRow } from '#engine/io';
import type { AgentShown, ShownSession, StepShown } from '../values/index.ts';
import type { LaunchPolicy } from './launch-planner.port.ts';

export interface RunMachine {
  readonly policy: LaunchPolicy;
  stallPaused(owner: string): void;
  stallResumed(owner: string): void;
  activityStarted(owner: string): void;
  stepShown(opening: boolean, place: StepShown, agent: AgentShown): Promise<boolean>;
  nameShown(text: string): Promise<void>;
  activityLines(head: string, sessions: readonly ShownSession[]): string[];
  refuseSpawns(): void;
  endChildren(): Promise<void>;
  liveness(): LivenessRow[];
  working(): string[];
  contextRead(subjectKey: string, actor: string, origins: readonly string[]): void;
  inPhase<T>(name: string, work: () => Promise<T>): Promise<T>;
  observe(observation: unknown): void;
  release(): Promise<void>;
}
