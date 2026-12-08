import { parsedArguments, completionScript, type Shell, SHELLS } from '../../lib/command-help/index.ts';
import { nearestName } from '../../lib/similar-names/index.ts';
import { type CliCommand, type CliCommandSpec, EXIT, TOOL_NAME, UsageError } from './cli-command.ts';
import { LISTED_COMMANDS, loadedCommands } from './command-loaders.ts';

const spec: CliCommandSpec = {
  name: 'completion',
  group: 'Set up',
  headline: 'Print a shell completion script.',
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
    const commands = [...(await loadedCommands(LISTED_COMMANDS)), command].map((known) => known.spec).sort((left, right) => left.name.localeCompare(right.name));
    deps.print(completionScript(shell, TOOL_NAME, commands));
    return EXIT.done;
  },
};
