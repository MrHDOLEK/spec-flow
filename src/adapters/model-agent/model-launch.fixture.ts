import type { AgentRunner, TurnRequest } from '../../core/process-engine/io/index.ts';
import type { ActorOutcome } from '../../processes/spec-flow/values/index.ts';
import { actorServerContext, type CodingAgentRun, CodingAgentRunner, launchLimit } from '../coding-agent/index.ts';
import { launchActor as codingLaunchActor, type LaunchStep, type TurnLaunch as CodingTurnLaunch } from '../coding-agent/launch-run.fixture.ts';
import { mastraTurnRunner, type ModelAgentRun, type ModelLaunchParts } from './index.ts';

export type ModelLaunchRun = CodingAgentRun & ModelAgentRun;

export type TurnLaunch = CodingTurnLaunch<ModelLaunchRun>;

export function modelLaunchParts(launch: TurnLaunch): ModelLaunchParts {
  return {
    serverContext: (host, step, cutShort, limit) => actorServerContext(launch.run, host, step, cutShort, limit),
    launchLimit: (step, model, endStep) => launchLimit(launch.run, step, model, endStep),
  };
}

function profileRunner(launch: TurnLaunch): AgentRunner {
  return launch.profile.runner === 'mastra-agent' ? mastraTurnRunner(launch, modelLaunchParts(launch)) : new CodingAgentRunner(launch);
}

export function launchActor(run: ModelLaunchRun & { sessions?: string[] }, step: LaunchStep, asked: Partial<Pick<TurnRequest, 'launch'>> = {}): Promise<ActorOutcome> {
  return codingLaunchActor(run, step, asked, profileRunner);
}
