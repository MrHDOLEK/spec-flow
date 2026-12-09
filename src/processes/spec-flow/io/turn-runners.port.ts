import type { AgentRunner } from '../../../core/process-engine/io/index.ts';
import type { TurnLaunch } from '../values/index.ts';

export type TurnRunners<Run, Tracing = unknown> = (launch: TurnLaunch<Run, Tracing>) => AgentRunner;
