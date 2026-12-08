import { parsedArguments } from '../../lib/command-help/index.ts';
import type { CliCommand, CliCommandSpec, CliDeps } from './cli-command.ts';
import { oneId } from './spec-id-argument.ts';
import { AUTO_OPTIONS, autoChoice, runSpecCommand, SPEC_ID_ARGUMENT } from './start.ts';

const spec: CliCommandSpec = {
  name: 'resume',
  group: 'Run a spec',
  headline: 'Ask the open questions and permissions again, then go on.',
  description:
    'Goes on with a suspended, interrupted or failed run from the place it stopped. It asks the open questions and permissions again first.',
  arguments: [SPEC_ID_ARGUMENT],
  options: [
    { name: 'accept-lines', type: 'boolean', description: 'Accept the log lines that the run did not write, and go on.' },
    ...AUTO_OPTIONS,
  ],
  examples: [
    { command: 'spec-run resume AG-9', description: 'Go on with AG-9 after you did what the stop asked.' },
    { command: 'spec-run resume AG-9 --accept-lines', description: 'Accept the log lines you added by hand, then go on.' },
  ],
};

async function resume(args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = oneId(parsed.positionals, 'resume');
  const choice = autoChoice(parsed);
  return runSpecCommand({ specId, kind: 'resume', ...choice, acceptLines: parsed.flag('accept-lines') === true }, deps);
}

export const command: CliCommand = { spec, run: resume };
