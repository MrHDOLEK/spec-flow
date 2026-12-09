import type { AgentRunner, Runner } from '../../core/process-engine/api/index.ts';
import type { ActorStep, TurnLaunch as RunTurnLaunch, TurnRunners as SpecTurnRunners } from '../../processes/spec-flow/api/index.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type LaunchTracing = import('../../adapters/coding-agent/index.ts').RunObservation['tracingContext'];

export type LaunchRun = import('../../adapters/coding-agent/index.ts').CodingAgentRun & import('../../adapters/model-agent/index.ts').ModelAgentRun;

export type LaunchStep = ActorStep<LaunchTracing>;

export type TurnLaunch = RunTurnLaunch<LaunchRun, LaunchTracing>;

export type TurnRunners = SpecTurnRunners<LaunchRun, LaunchTracing>;

type RunnerAdapters = Pick<WiringAdapters, 'codingAgent' | 'modelAgent'>;

export function turnRunners({ codingAgent, modelAgent }: RunnerAdapters): TurnRunners {
  const runnersByKey: Readonly<Record<Runner, TurnRunners>> = {
    'claude-code': (launch) => new codingAgent.CodingAgentRunner(launch),
    'mastra-agent': (launch) =>
      modelAgent.mastraTurnRunner(launch, {
        serverContext: (host, step, cutShort, limit) => codingAgent.actorServerContext(launch.run, host, step, cutShort, limit),
        launchLimit: (step, model, endStep) => codingAgent.launchLimit(launch.run, step, model, endStep),
      }),
  };
  return (launch: TurnLaunch): AgentRunner => runnersByKey[launch.profile.runner](launch);
}
