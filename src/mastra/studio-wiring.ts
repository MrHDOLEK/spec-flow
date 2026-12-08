import type { RunMeterSink } from '../core/process-engine/io/index.ts';
import { absentLineChannel } from '../bridges/terminal-view/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { type ProcessWiring, processFlowParts, processWiring, repositoryPath } from './run-wiring.ts';

export function studioWiring(env: NodeJS.ProcessEnv, cwd: string = repositoryPath(env), meter?: RunMeterSink): ProcessWiring {
  const redactor = new SecretRedactor();
  return processWiring({ redactor, terminal: absentLineChannel(redactor), env, cwd, parts: processFlowParts(env, { cwd, redactor }), ...(meter ? { meter } : {}) });
}
