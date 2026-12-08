import { parsedArguments } from '../../lib/command-help/index.ts';
import { explainedSpec } from '../start-up/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';
import { noSpec, SPEC_ID_ARGUMENT } from './start.ts';

const spec: CliCommandSpec = {
  name: 'explain',
  group: 'Inspect',
  headline: 'Print the plan of a spec in three views.',
  description:
    'Prints the plan of a spec before its first turn: as written, as checked, and as the host steps it runs in. The checked view names each context source and post action where it attaches. It starts no run.',
  arguments: [SPEC_ID_ARGUMENT],
  examples: [{ command: 'spec-run explain AG-9', description: 'Print the plan of AG-9.' }],
};

async function explain(args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = formedId(oneId(parsed.positionals, 'explain'), 'explain');
  if (!(await deps.flow.specKnown(specId))) {
    deps.warn(noSpec(specId));
    return EXIT.failed;
  }
  for (const line of await explainedSpec(specId, deps.redactor)) deps.print(line);
  return EXIT.done;
}

export const command: CliCommand = { spec, run: explain };
