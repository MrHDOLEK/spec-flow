import type { Clock } from '../../../lib/clock/index.ts';
import type { AgentRunnerFactory, ContextSource, PartFactory, PostRunAction, TaskWork } from '../io/index.ts';
import type { EngineConfig } from '../runtime/index.ts';

export interface EngineConfigBuilder {
  runner(key: string, factory: AgentRunnerFactory): EngineConfigBuilder;
  contextSource(key: string, factory: PartFactory<ContextSource<unknown>>): EngineConfigBuilder;
  postRunAction(key: string, factory: PartFactory<PostRunAction>): EngineConfigBuilder;
  taskWork(key: string, factory: PartFactory<TaskWork<unknown>>): EngineConfigBuilder;
  clock(clock: Clock): EngineConfigBuilder;
  build(): EngineConfig;
}
