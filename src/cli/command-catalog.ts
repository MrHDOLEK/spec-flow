import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type CliCommand, isCliCommand } from './cli-command.ts';

const COMMAND_FOLDER = import.meta.dirname;
const COMMAND_NAME = /^[a-z][a-z-]*$/;
const COMMAND_FILE = /^([a-z][a-z-]*)\.ts$/;

export async function commandNamed(name: string): Promise<CliCommand | undefined> {
  if (!COMMAND_NAME.test(name)) return undefined;
  const path = join(COMMAND_FOLDER, `${name}.ts`);
  if (!existsSync(path)) return undefined;
  const loaded: { command?: unknown } = await import(pathToFileURL(path).href);
  return isCliCommand(loaded.command) && loaded.command.spec.name === name ? loaded.command : undefined;
}

export async function allCommands(): Promise<CliCommand[]> {
  const names = readdirSync(COMMAND_FOLDER)
    .map((file) => COMMAND_FILE.exec(file)?.[1])
    .filter((name): name is string => name !== undefined)
    .sort();
  const commands: CliCommand[] = [];
  for (const name of names) {
    const command = await commandNamed(name);
    if (command) commands.push(command);
  }
  return commands;
}
