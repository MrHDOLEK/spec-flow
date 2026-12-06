import { alignFileTables } from '../flow-record/markdown-table.ts';
import { type CliCommand, EXIT, UsageError } from './cli-command.ts';

export const command: CliCommand = {
  usage: ['align <file>...'],
  run: async (args, deps) => {
    if (args.length === 0) throw new UsageError('align takes one or more Markdown files');
    for (const file of args) {
      const tables = alignFileTables(file);
      deps.print(`${file}: aligned ${tables} ${tables === 1 ? 'table' : 'tables'}`);
    }
    return EXIT.done;
  },
};
