import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished } from 'vitest';
import { versionHistoryContract } from '../../core/process-engine/io/version-history.contract.ts';
import { SpawnedGit } from '../../lib/git-commands/index.ts';
import { programGroups } from '../../lib/spawned-programs/index.ts';
import { GitVersionHistory, GuardedGit } from './index.ts';

function quietHome(base: string): NodeJS.ProcessEnv {
  const home = join(base, 'home');
  mkdirSync(home);
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Contract\n\temail = contract@example.invalid\n[init]\n\tdefaultBranch = main\n');
  return { PATH: process.env.PATH, HOME: home };
}

versionHistoryContract('GitVersionHistory on GuardedGit', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'version-history-')));
  const programs = programGroups();
  onTestFinished(async () => {
    await programs.endAll(0);
    rmSync(base, { recursive: true, force: true });
  });
  const environment = quietHome(base);
  const repository = join(base, 'repository');
  const outside = join(base, 'outside');
  mkdirSync(repository);
  mkdirSync(outside);
  spawnSync('git', ['init', '-q'], { cwd: repository, env: environment });
  spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'chore: begin'], { cwd: repository, env: environment });
  return {
    history: new GitVersionHistory(new GuardedGit(new SpawnedGit(programs, environment), environment)),
    repository,
    outside,
    copyPath: (branch) => join(base, `copy-${branch}`),
    change: async (path, text, folder = repository) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    },
  };
});
