import type { AgentRunner } from '#engine/io';
import type { TurnLaunch } from '../values/index.ts';

export type TurnRunners<Run, Tracing = unknown> = (launch: TurnLaunch<Run, Tracing>) => AgentRunner;
