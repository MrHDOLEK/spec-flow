import type { RunMeterSink } from '../flow-contracts/context-meter.ts';
import { absentTerminal } from '../owner-prompts/owner-terminal.ts';
import { SecretRedactor } from '../secret-redaction/secret-redaction.ts';
import { type ProcessWiring, processFlowParts, processWiring, repositoryPath } from './run-wiring.ts';

export function studioWiring(env: NodeJS.ProcessEnv, cwd: string = repositoryPath(env), meter?: RunMeterSink): ProcessWiring {
  const redactor = new SecretRedactor();
  return processWiring({ redactor, terminal: absentTerminal(redactor), env, cwd, parts: processFlowParts(env, { cwd, redactor }), ...(meter ? { meter } : {}) });
}
