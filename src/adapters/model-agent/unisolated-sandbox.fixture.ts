import { LocalSandbox } from '@mastra/core/workspace';
import { onTestFinished } from 'vitest';
import type { Environment } from '#lib/child-environment';
import { type AgentPlaces, type LocalSandboxChoice, localWriteDenies } from './local-agent-sandbox.ts';

export function unisolatedSandbox(places: AgentPlaces, env: Environment): LocalSandboxChoice {
  const sandbox = new LocalSandbox({ workingDirectory: places.worktree, isolation: 'none', env: { ...env, TMPDIR: places.tmp } });
  onTestFinished(() => sandbox.destroy());
  return { sandbox, writeDenies: localWriteDenies(places), readsHostFiles: false };
}
