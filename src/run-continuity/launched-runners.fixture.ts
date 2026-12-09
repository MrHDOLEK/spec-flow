import type { TurnHost } from '../core/process-engine/io/index.ts';
import { type ActorOutcome, launchedStep } from '../processes/spec-flow/values/index.ts';
import { outcomeRunner } from '../processes/spec-flow/io/index.ts';
import type { LaunchRun, LaunchStep, TurnRunners } from '../command-line/start-up/index.ts';

export type StepLaunch = (run: LaunchRun, step: LaunchStep, host: TurnHost) => Promise<ActorOutcome>;

export function launchedRunners(launch: StepLaunch): TurnRunners {
  return (turn) => outcomeRunner(turn, (request, host) => launch(turn.run, launchedStep(turn, request), host));
}
