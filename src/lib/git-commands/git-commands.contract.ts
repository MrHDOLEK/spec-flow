import { describe, expect, it } from 'vitest';
import type { GitCommands } from './index.ts';

export type GitUnderTest = {
  readonly git: GitCommands;
  readonly repository: string;
};

export const INSIDE_WORK_TREE = ['rev-parse', '--is-inside-work-tree'];
export const TOP_FOLDER = ['rev-parse', '--show-toplevel'];
export const MISSING_OBJECT = ['cat-file', '-t', 'no-such-object'];

export function gitCommandsContract(name: string, setUp: () => GitUnderTest): void {
  describe(`git-commands contract: ${name}`, () => {
    it('a call that succeeds replies with exit code 0 and its whole stdout', async () => {
      const { git, repository } = setUp();

      const reply = await git.run(INSIDE_WORK_TREE, { cwd: repository });

      expect(reply).toEqual({ code: 0, stdout: 'true\n', stderr: '' });
    });

    it('a call that fails replies with its non-zero exit code and its stderr', async () => {
      const { git, repository } = setUp();

      const reply = await git.run(MISSING_OBJECT, { cwd: repository });

      expect(reply.code).toBeGreaterThan(0);
      expect(reply.stderr).toContain('no-such-object');
    });

    it('a call runs in the folder it names', async () => {
      const { git, repository } = setUp();

      const reply = await git.run(TOP_FOLDER, { cwd: repository });

      expect(reply.stdout).toBe(`${repository}\n`);
    });
  });
}
