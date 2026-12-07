import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { SHELLS, type Shell } from '../cli-help/completion-scripts.ts';
import { subcommandsOf } from '../cli-help/command-spec.ts';
import { ACTOR_NAMES } from '../run-configuration/configuration-schema.ts';
import { type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { allCommands } from './command-catalog.ts';
import { command } from './completion.ts';

const NAMED: Record<Shell, (name: string) => string> = {
  zsh: (name) => `'${name}:`,
  bash: (name) => ` ${name}) `,
  fish: (name) => ` -a ${name} -d `,
};

const CHECKED_SYNTAX: readonly Shell[] = ['zsh', 'bash'];

async function script(shell: string): Promise<string> {
  const printed: string[] = [];
  const deps = { print: (line: string) => printed.push(line) } as unknown as CliDeps;
  expect(await command.run([shell], deps)).toBe(EXIT.done);
  return printed.join('\n');
}

describe('completion', () => {
  it('completion: each script names every command and every subcommand', async () => {
    const specs = (await allCommands()).map((loaded) => loaded.spec);
    for (const shell of SHELLS) {
      const text = (await script(shell)).replaceAll(/\)\n/g, ') \n');
      for (const spec of specs) {
        expect(text, `${shell} ${spec.name}`).toContain(NAMED[shell](spec.name));
        for (const sub of subcommandsOf(spec)) expect(text, `${shell} ${spec.name} ${sub.name}`).toContain(NAMED[shell](sub.name));
      }
      expect(text).toContain(ACTOR_NAMES.join(' '));
    }
  });

  it('completion: the zsh and bash scripts parse in their shells', async () => {
    for (const shell of CHECKED_SYNTAX) {
      const checked = spawnSync(shell, ['-n'], { input: await script(shell), encoding: 'utf8' });
      expect({ shell, status: checked.status, stderr: checked.stderr }).toEqual({ shell, status: 0, stderr: '' });
    }
  });

  it('completion: an unknown shell is a usage error that names the near shell', async () => {
    await expect(script('zhs')).rejects.toThrow(UsageError);
    await expect(script('zhs')).rejects.toMatchObject({ suggestion: 'zsh' });
  });
});
