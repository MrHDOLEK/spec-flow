import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { specNewRefusal } from '../actor-operations/text-rules.ts';
import { isSpecId } from '../spec-id/spec-id-form.ts';
import { type CliCommand, EXIT, UsageError } from './cli-command.ts';

function fileText(path: string | undefined, option: string): string | undefined {
  if (path === undefined) return undefined;
  if (!existsSync(path)) throw new UsageError(`${option} names a file, and ${path} is none`);
  return readFileSync(path, 'utf8');
}

export const command: CliCommand = {
  usage: ['new [<ID>] <title> [--brief <file> | --work <file>] [--worktree] [--auto]'],
  run: async (args, deps) => {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { brief: { type: 'string' }, work: { type: 'string' }, worktree: { type: 'boolean' }, auto: { type: 'boolean' } },
    });
    const [first, ...others] = positionals;
    const id = isSpecId(first) ? first : undefined;
    const title = (id ? others : positionals).join(' ').trim();
    if (!title) throw new UsageError('new takes a title');
    if (values.brief !== undefined && values.work !== undefined) throw new UsageError('new takes --brief or --work, not both');
    const request = { title, id, brief: fileText(values.brief, '--brief'), work: fileText(values.work, '--work') };
    const refusal = specNewRefusal(request);
    if (refusal) {
      deps.warn(refusal);
      return EXIT.failed;
    }
    deps.print(await deps.flow.newSpec({ ...request, worktree: values.worktree === true, auto: values.auto === true }));
    return EXIT.done;
  },
};
