import type { TurnHost } from '#engine/io';
import { type ActorOutcome, launchedStep } from '#processes/spec-flow/values';
import { outcomeRunner } from '#processes/spec-flow/io';
import type { LaunchRun, LaunchStep, TurnRunners } from '#command-line/start-up';

export type StepLaunch = (run: LaunchRun, step: LaunchStep, host: TurnHost) => Promise<ActorOutcome>;

export function launchedRunners(launch: StepLaunch): TurnRunners {
  return (turn) => outcomeRunner(turn, (request, host) => launch(turn.run, launchedStep(turn, request), host));
}
