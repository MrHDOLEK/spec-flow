import { existsSync, readFileSync } from 'node:fs';
import { parsedArguments } from '../../lib/command-help/index.ts';
import { specNewRefusal } from '../../processes/spec-flow/api/index.ts';
import { isSpecId } from '../../processes/spec-flow/values/index.ts';
import { type CliCommand, type CliCommandSpec, EXIT, UsageError } from './cli-command.ts';

function fileText(path: string | undefined, option: string): string | undefined {
  if (path === undefined) return undefined;
  if (!existsSync(path)) throw new UsageError(`${option} names a file, and ${path} is none`);
  return readFileSync(path, 'utf8');
}

const spec: CliCommandSpec = {
  name: 'new',
  group: 'Run a spec',
  headline: 'Open a spec with its ticket folder and its card in Backlog.',
  description:
    'Opens a spec with mode: run, its ticket folder in the vault and its card in Backlog. A Claude Code session or Codex opens one the same way through the operation spec_new of spec-run mcp.',
  arguments: [
    { name: 'ID', description: 'The spec ID, such as AG-9. Without it, the flow takes the next free ID.', required: false },
    { name: 'title', description: 'The title of the spec. The words join with spaces.', required: true, variadic: true },
  ],
  options: [
    { name: 'brief', type: 'string', value: 'file', description: 'A file with the brief for the analyst. It excludes --work.' },
    { name: 'work', type: 'string', value: 'file', description: "A file with the design. It goes into the analyst's ## Work. It excludes --brief." },
    { name: 'worktree', type: 'boolean', description: 'Open the spec in its own worktree.' },
    { name: 'auto', type: 'boolean', description: 'Set auto on the spec, so the agents settle the questions.' },
  ],
  examples: [
    { command: 'spec-run new "Add a retry to the fetch" --brief brief.md', description: 'Open a spec with the next free ID and a brief.' },
    { command: 'spec-run new AG-9 "Print the date" --work design.md --worktree', description: 'Open AG-9 in its own worktree with a design.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    const [first, ...others] = parsed.positionals;
    const id = isSpecId(first) ? first : undefined;
    const title = (id ? others : parsed.positionals).join(' ').trim();
    if (!title) throw new UsageError('new takes a title');
    const brief = parsed.text('brief');
    const work = parsed.text('work');
    if (brief !== undefined && work !== undefined) throw new UsageError('new takes --brief or --work, not both');
    const request = { title, id, brief: fileText(brief, '--brief'), work: fileText(work, '--work') };
    const refusal = specNewRefusal(request);
    if (refusal) {
      deps.warn(refusal);
      return EXIT.failed;
    }
    deps.print(await deps.flow.newSpec({ ...request, worktree: parsed.flag('worktree') === true, auto: parsed.flag('auto') === true }));
    return EXIT.done;
  },
};
