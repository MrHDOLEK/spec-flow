import { parsedArguments } from '../../lib/command-help/index.ts';
import type { ExecutionViewFactory } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { type AttachPlace, attachToServer, fullExecutionView, lineExecutionView } from '../start-up/index.ts';
import type { CliCommand, CliCommandSpec, CliDeps } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

type ViewChoice = (deps: CliDeps, redactor: Redactor) => Promise<ExecutionViewFactory>;

async function shownView(deps: CliDeps, redactor: Redactor): Promise<ExecutionViewFactory> {
  if (!process.stdout.isTTY) return lineExecutionView(deps.print);
  return fullExecutionView({ promptLine: true, redactor });
}

export async function attachTo(place: AttachPlace, deps: CliDeps, view: ViewChoice = shownView): Promise<number> {
  return attachToServer(place, deps, (redactor) => view(deps, redactor));
}

const spec: CliCommandSpec = {
  name: 'attach',
  group: 'Server and sessions',
  headline: 'Follow a spec that runs under serve, and answer its prompts.',
  description: 'Connects to the run server, shows the run of one spec and takes your answers to its questions and permissions. It opens no panels.',
  arguments: [{ name: 'ID', description: 'The spec ID, such as AG-9.', required: true }],
  options: [{ name: 'url', type: 'string', value: 'url', description: 'The URL of the run server. Without it, the URL comes from serve.host and serve.port.' }],
  examples: [
    { command: 'spec-run attach AG-9', description: 'Follow AG-9 on the local run server.' },
    { command: 'spec-run attach AG-9 --url http://127.0.0.1:4112', description: 'Follow AG-9 on the run server at this URL.' },
  ],
};

async function attach(view: ViewChoice, args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = formedId(oneId(parsed.positionals, 'attach'), 'attach');
  return attachTo({ specId, url: parsed.text('url') }, deps, view);
}

export const command: CliCommand = {
  spec,
  run: (args, deps) => attach(shownView, args, deps),
};
