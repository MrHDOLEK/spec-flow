import type { CliCommand } from './cli-command.ts';
import { type CommandLoaders, LISTED_COMMANDS, loadedCommand, loadedCommands } from './command-loaders.ts';

export const COMMAND_TABLE: CommandLoaders = { ...LISTED_COMMANDS, completion: () => import('./completion.ts') };

export function commandNamed(name: string): Promise<CliCommand | undefined> {
  return loadedCommand(COMMAND_TABLE, name);
}

export function allCommands(): Promise<CliCommand[]> {
  return loadedCommands(COMMAND_TABLE);
}
