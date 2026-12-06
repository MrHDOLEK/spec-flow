import { type CliCommand, UsageError } from './cli-command.ts';

export const command: CliCommand = {
  usage: ['mcp'],
  run: async (args, deps) => {
    if (args.length > 0) throw new UsageError('mcp takes no arguments');
    return deps.serveSession();
  },
};
