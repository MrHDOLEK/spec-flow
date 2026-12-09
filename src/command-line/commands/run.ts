import { parsedArguments } from '#lib/command-help';
import { nearestName } from '#lib/similar-names';
import { PROCESS_NAMES } from '../start-up/index.ts';
import { executionLines } from '../views/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

const spec: CliCommandSpec = {
  name: 'run',
  group: 'Run a process',
  headline: 'Run one execution of a process on a subject until its end.',
  description:
    'Looks the process up in the process table and runs one execution of it on the subject. The execution keeps its rows in the table of its process. The spec flow has its own commands, start and resume.',
  arguments: [
    { name: 'process', description: 'The name of the process.', required: true, choices: PROCESS_NAMES },
    { name: 'subject', description: 'What the execution works on, such as the topic of a research.', required: true },
  ],
  examples: [{ command: "spec-run run research 'lock-free queues'", description: 'Research one topic and keep the execution in its own table.' }],
};

function processAndSubject(positionals: string[]): { name: string; subject: string } {
  const [name, subject, ...rest] = positionals;
  if (name === undefined || subject === undefined || rest.length > 0) throw new UsageError('run takes one process and one subject');
  if (!PROCESS_NAMES.includes(name)) throw new UsageError(`run takes one of the processes ${PROCESS_NAMES.join(', ')}`, nearestName(name, PROCESS_NAMES));
  return { name, subject };
}

async function run(args: string[], deps: CliDeps): Promise<number> {
  const { name, subject } = processAndSubject(parsedArguments(spec, args).positionals);
  const { lines, code } = executionLines(name, subject, await deps.runProcess(name, subject));
  for (const line of lines) (code === EXIT.done ? deps.print : deps.warn)(line);
  return code;
}

export const command: CliCommand = { spec, run };
