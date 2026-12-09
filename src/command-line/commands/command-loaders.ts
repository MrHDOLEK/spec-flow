import { type CliCommand, isCliCommand } from './cli-command.ts';

export type CommandModule = { readonly command?: unknown };

export type CommandLoaders = Readonly<Record<string, () => Promise<CommandModule>>>;

export const LISTED_COMMANDS: CommandLoaders = {
  abandon: () => import('./abandon.ts'),
  access: () => import('./access.ts'),
  account: () => import('./account.ts'),
  align: () => import('./align.ts'),
  attach: () => import('./attach.ts'),
  board: () => import('./board.ts'),
  config: () => import('./config.ts'),
  explain: () => import('./explain.ts'),
  install: () => import('./install.ts'),
  mcp: () => import('./mcp.ts'),
  new: () => import('./new.ts'),
  resume: () => import('./resume.ts'),
  run: () => import('./run.ts'),
  serve: () => import('./serve.ts'),
  start: () => import('./start.ts'),
  status: () => import('./status.ts'),
  vault: () => import('./vault.ts'),
  watch: () => import('./watch.ts'),
};

export async function loadedCommand(loaders: CommandLoaders, name: string): Promise<CliCommand | undefined> {
  const load = Object.hasOwn(loaders, name) ? loaders[name] : undefined;
  if (!load) return undefined;
  const { command } = await load();
  return isCliCommand(command) && command.spec.name === name ? command : undefined;
}

export async function loadedCommands(loaders: CommandLoaders): Promise<CliCommand[]> {
  const commands: CliCommand[] = [];
  for (const name of Object.keys(loaders).sort()) {
    const command = await loadedCommand(loaders, name);
    if (command) commands.push(command);
  }
  return commands;
}
