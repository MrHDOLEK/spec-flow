import { parsedArguments } from '../cli-help/argument-parser.ts';
import { completionScript, type Shell, SHELLS } from '../cli-help/completion-scripts.ts';
import { nearestName } from '../cli-help/nearest-name.ts';
import { type CliCommand, type CliCommandSpec, EXIT, TOOL_NAME, UsageError } from './cli-command.ts';
import { allCommands } from './command-catalog.ts';

const spec: CliCommandSpec = {
  name: 'completion',
  group: 'Set up',
  summary: 'Print a shell completion script.',
  description:
    'Prints a completion script for zsh, bash or fish. It completes the commands, their commands, their options and the actor names. Save it where your shell reads completions.',
  arguments: [{ name: 'shell', description: 'The shell to complete in.', required: true, choices: SHELLS }],
  examples: [
    { command: 'spec-run completion zsh > ~/.zfunc/_spec-run', description: 'Install the zsh completion. ~/.zfunc is on fpath before compinit runs.' },
    { command: 'spec-run completion bash > ~/.local/share/bash-completion/completions/spec-run', description: 'Install the bash completion.' },
    { command: 'spec-run completion fish > ~/.config/fish/completions/spec-run.fish', description: 'Install the fish completion.' },
  ],
};

function isShell(name: string): name is Shell {
  return (SHELLS as readonly string[]).includes(name);
}

function chosenShell(positionals: readonly string[]): Shell {
  const [shell, ...extra] = positionals;
  const takes = `completion takes ${SHELLS.join(', ')}`;
  if (shell === undefined || extra.length > 0) throw new UsageError(takes);
  if (!isShell(shell)) throw new UsageError(`${takes}, not ${shell}`, nearestName(shell, SHELLS));
  return shell;
}

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const shell = chosenShell(parsedArguments(spec, args).positionals);
    const commands = (await allCommands()).map((known) => known.spec);
    deps.print(completionScript(shell, TOOL_NAME, commands));
    return EXIT.done;
  },
};
