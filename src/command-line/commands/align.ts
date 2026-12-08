import { alignFileTables } from '../../processes/spec-flow/values/index.ts';
import { NodeTextFiles } from '../../lib/text-files/index.ts';
import { type CliCommand, type CliCommandSpec, EXIT, UsageError } from './cli-command.ts';

const spec: CliCommandSpec = {
  name: 'align',
  group: 'Board and notes',
  headline: 'Pad the tables of Markdown files.',
  description: 'Pads the cells of each table in each file, so the columns line up. It counts wide characters and emoji as two columns.',
  arguments: [{ name: 'file', description: 'A Markdown file to align.', required: true, variadic: true }],
  examples: [{ command: 'spec-run align docs/specs/AG-9-print-the-date.md', description: 'Align the tables of one spec file.' }],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    if (args.length === 0) throw new UsageError('align takes one or more Markdown files');
    const files = new NodeTextFiles();
    for (const file of args) {
      const tables = alignFileTables(files, file);
      deps.print(`${file}: aligned ${tables} ${tables === 1 ? 'table' : 'tables'}`);
    }
    return EXIT.done;
  },
};
