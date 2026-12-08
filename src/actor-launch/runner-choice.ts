import { stepProfile } from '../actor-profiles/launch-plan.ts';
import { launchCodingAgent } from '../adapters/coding-agent/index.ts';
import type { ActorOutcome, ActorStep, LaunchRun } from './actor-launch.ts';
import { launchModelAgent } from './model-agent-launch.ts';

export async function launchActor(run: LaunchRun, step: ActorStep): Promise<ActorOutcome> {
  const profile = stepProfile(run.policy, { ...step, specId: run.specId });
  if (profile.runner === 'mastra-agent') return launchModelAgent(run, step, profile);
  return launchCodingAgent(run, step);
}
