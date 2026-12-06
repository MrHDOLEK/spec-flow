import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitHookPlaces } from './git-hook-places.ts';

function cleanGit(home: string): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), HOME: home, XDG_CONFIG_HOME: join(home, '.config') };
}

function hookedHome() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-hooks-')));
  const home = join(root, 'home');
  const agents = join(root, 'agents', 'workflow', 'git');
  const elsewhere = join(root, 'elsewhere');
  for (const folder of [join(home, '.config', 'git'), join(agents, 'hooks'), join(agents, 'checks'), elsewhere]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(agents, 'hooks', 'dispatch.sh'), '#!/usr/bin/env bash\n');
  writeFileSync(join(elsewhere, 'pre-push'), '#!/bin/sh\n');
  symlinkSync(join(elsewhere, 'pre-push'), join(agents, 'hooks', 'pre-push'));
  symlinkSync(join(agents, 'hooks'), join(home, '.config', 'git', 'hooks'));
  writeFileSync(join(home, '.gitconfig'), `[core]\n\thooksPath = ${join(home, '.config', 'git', 'hooks')}\n`);
  const repository = join(root, 'repo');
  execFileSync('git', ['init', '-q', repository], { env: cleanGit(home) });
  execFileSync('git', ['-C', repository, 'config', 'agents.repoHooks', '.githooks'], { env: cleanGit(home) });
  execFileSync('git', ['-C', repository, 'config', 'core.hooksPath', 'local-hooks'], { env: cleanGit(home) });
  mkdirSync(join(repository, 'docs'));
  return { root, home, agents, elsewhere, repository };
}

describe('profile: git hook places', () => {
  it('profile: git hook places: the global hooks folder, the folders its dispatcher runs from and the repository hooks are read with the links resolved', () => {
    const { home, agents, elsewhere, repository } = hookedHome();
    const places = gitHookPlaces({ home, cwd: join(repository, 'docs') });
    expect(places).toEqual(
      expect.arrayContaining([join(home, '.config', 'git', 'hooks'), join(agents, 'hooks'), join(agents, 'checks'), join(elsewhere, 'pre-push'), join(repository, '.githooks'), join(repository, 'local-hooks')]),
    );
  });

  it('profile: git hook places: a home without git config and a folder outside a repository give no places', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-hooks-')));
    expect(gitHookPlaces({ home: root, cwd: root })).toEqual([]);
  });
});
