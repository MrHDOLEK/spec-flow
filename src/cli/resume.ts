import type { CliCommand } from './cli-command.ts';
import { runSpecCommand } from './start.ts';

export const command: CliCommand = {
  usage: ['resume <ID> [--accept-lines] [--auto | --noauto]'],
  run: (args, deps) => runSpecCommand('resume', args, deps),
};
