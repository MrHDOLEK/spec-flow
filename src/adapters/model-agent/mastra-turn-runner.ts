import type { AgentRunner, RunnerAbilities } from '../../core/process-engine/io/index.ts';
import { launchedModelTurn, type ModelLaunchParts, type ModelTurnLaunch } from './model-agent-launch.ts';

const MODEL_RUNNER_ABILITIES: RunnerAbilities = {
  holdsEndUntilRecorded: false,
  rewritesToolInput: false,
  resumesSessions: false,
  writesFiles: true,
  judgesCalls: true,
  loadsSkills: false,
};

export function mastraTurnRunner(launch: ModelTurnLaunch, parts: ModelLaunchParts): AgentRunner {
  return { abilities: MODEL_RUNNER_ABILITIES, start: (request, host, signal) => launchedModelTurn(launch, parts, request, host, signal) };
}
