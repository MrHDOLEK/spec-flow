import type { MeterSink } from '../../core/process-engine/api/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { type ProcessWiring, processFlowParts, processWiring, repositoryPath } from './process-wiring.root.ts';
import type { ClaimObjects } from './run-claims.ts';
import { wiringAdapters } from './wiring-adapters.ts';

export async function studioWiring(objects: ClaimObjects, env: NodeJS.ProcessEnv, cwd: string = repositoryPath(env), meter?: MeterSink): Promise<ProcessWiring> {
  const { absentLineChannel } = await import('../../bridges/terminal-view/index.ts');
  const redactor = new SecretRedactor();
  const adapters = await wiringAdapters();
  const parts = await processFlowParts(env, { cwd, redactor }, adapters);
  return processWiring({ objects, redactor, terminal: absentLineChannel(redactor), env, cwd, parts, adapters, ...(meter ? { meter } : {}) });
}
