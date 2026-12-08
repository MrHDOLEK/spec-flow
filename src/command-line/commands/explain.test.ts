import { describe, expect, it } from 'vitest';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { type CliDeps, EXIT } from './cli-command.ts';
import { command as explainCommand } from './explain.ts';

type Explained = { code: number; out: string[] };

async function explained(redactor: SecretRedactor): Promise<Explained> {
  const out: string[] = [];
  const deps = { flow: { specKnown: async () => true }, print: (line: string) => out.push(line), warn: () => {}, redactor } as unknown as CliDeps;
  const code = await explainCommand.run(['ZZ-1'], deps);
  return { code, out };
}

function viewOf(out: readonly string[], title: string): readonly string[] {
  const start = out.indexOf(`  ${title}`);
  const next = out.findIndex((line, at) => at > start && /^ {2}\S/.test(line));
  return out.slice(start + 1, next < 0 ? undefined : next);
}

describe('explain three views', () => {
  it('explain prints the plan of a spec as written, as checked with the Spec Kit source on the actor steps only, and as host steps', async () => {
    const { code, out } = await explained(new SecretRedactor());

    const checked = viewOf(out, 'As checked').join('\n');

    expect(code).toBe(EXIT.done);
    expect(out[0]).toBe('Process spec-flow for ZZ-1');
    expect(out.filter((line) => /^ {2}\S/.test(line))).toEqual(['  As written', '  As checked', '  Host steps']);
    expect(checked).toContain('agent-step analyst-work\n          context: spec-kit at turn-start');
    expect(checked).toContain('second-opinion analyst-critique\n          context: none');
    expect(checked).toContain('[spec-kit-archive before close item worktree-closed when archiveChosen] · worktree-closed');
    expect(viewOf(out, 'Host steps')).toEqual([
      '    claim',
      '    analyst',
      '    researcher',
      '    architect',
      '    developer (developer-lead, developer-slice per item, developer-join) until developer-condition',
      '    qa',
      '    close',
      '    postmortem',
    ]);
  });

  it('explain passes every line through the redactor of the process', async () => {
    const redactor = new SecretRedactor();
    redactor.remember('PLACE_TOKEN', 'developer-condition');

    const { out } = await explained(redactor);

    expect(out.join('\n')).not.toContain('developer-condition');
  });
});
