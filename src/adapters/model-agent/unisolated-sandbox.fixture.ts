import { onTestFinished } from 'vitest';
import type { Environment } from '#lib/child-environment';
import { type AgentPlaces, hostAgentSandbox, type LocalSandboxChoice } from './local-agent-sandbox.ts';

export function unisolatedSandbox(places: AgentPlaces, env: Environment): LocalSandboxChoice {
  const choice = hostAgentSandbox(places, env);
  onTestFinished(() => choice.sandbox.destroy());
  return choice;
}
