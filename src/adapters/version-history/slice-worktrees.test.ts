import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { GitCommands } from '../../lib/git-commands/index.ts';
import { DiskRepositoryFiles } from '../spec-files/index.ts';
import { HistorySliceWorktrees } from '../../processes/spec-flow/io/index.ts';
import { keptSliceLines } from '../../processes/spec-flow/reducers/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { gitIn, guardedTestGit } from './git-repository.fixture.ts';
import { GitVersionHistory } from './index.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function git(dir: string, ...args: string[]): string {
  const answer = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
  return answer.stdout.trim();
}

const STATUS_FAILED = { code: 128, stdout: '', stderr: 'fatal: index file corrupt' };

function statusFails(git: GitCommands): GitCommands {
  return { run: (args, place) => (args[0] === 'status' ? Promise.resolve(STATUS_FAILED) : git.run(args, place)) };
}

function sliceWorktrees(repo: string, branch: string, git: GitCommands = guardedTestGit()): HistorySliceWorktrees {
  return new HistorySliceWorktrees({ history: new GitVersionHistory(git), files: new DiskRepositoryFiles() }, repo, branch);
}

function specRepository(): string {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-slices-'));
  folders.push(root);
  const repo = join(root, 'gate');
  spawnSync('git', ['init', '-q', '-b', 'main', repo]);
  git(repo, 'config', 'core.hooksPath', '/dev/null');
  writeFileSync(join(repo, 'README.md'), '# gate\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-q', '-m', 'first');
  git(repo, 'checkout', '-q', '-b', 'ZZ-1');
  return repo;
}

function commitIn(worktree: string, file: string): void {
  writeFileSync(join(worktree, file), `${file}\n`);
  git(worktree, 'add', file);
  git(worktree, 'commit', '-q', '-m', `add ${file}`);
}

function branches(repo: string): string[] {
  return git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort();
}

describe('developer slices', { timeout: PROCESS_TEST_MS }, () => {
  it('slices: clean removed, dirty kept', async () => {
    const repo = specRepository();
    const worktrees = sliceWorktrees(repo, 'ZZ-1');
    const joined = await worktrees.ensure('S1');
    const dirty = await worktrees.ensure('S2');
    const unjoined = await worktrees.ensure('S3');
    commitIn(joined, 'one.txt');
    commitIn(dirty, 'two.txt');
    commitIn(unjoined, 'three.txt');
    git(repo, 'merge', '-q', '--no-edit', 'ZZ-1-s1', 'ZZ-1-s2');
    writeFileSync(join(dirty, 'notes.txt'), 'not committed\n');

    const cleanup = await worktrees.removeJoined(['S1', 'S2', 'S3', 'S9']);

    expect(cleanup.removed).toEqual(['S1']);
    expect(existsSync(joined)).toBe(false);
    expect(existsSync(join(dirty, 'notes.txt'))).toBe(true);
    expect(existsSync(join(unjoined, 'three.txt'))).toBe(true);
    expect(branches(repo)).toEqual(['ZZ-1', 'ZZ-1-s2', 'ZZ-1-s3', 'main']);
    expect(keptSliceLines(cleanup)).toEqual([
      `slice worktree kept: S2: ${dirty}: uncommitted files`,
      `slice worktree kept: S3: ${unjoined}: commits not in ZZ-1`,
    ]);
  });

  it('slices: a slice that git branch -d would refuse keeps its worktree and its branch', async () => {
    const repo = specRepository();
    const worktrees = sliceWorktrees(repo, 'ZZ-1');
    const joined = await worktrees.ensure('S1');
    commitIn(joined, 'one.txt');
    git(repo, 'merge', '-q', '--no-edit', 'ZZ-1-s1');
    git(repo, 'checkout', '-q', 'main');

    const cleanup = await worktrees.removeJoined(['S1']);

    expect(cleanup.removed).toEqual([]);
    expect(existsSync(join(joined, 'one.txt'))).toBe(true);
    expect(branches(repo)).toEqual(['ZZ-1', 'ZZ-1-s1', 'main']);
    expect(keptSliceLines(cleanup)).toEqual([`slice worktree kept: S1: ${joined}: ZZ-1-s1 is not merged into main, the branch ${repo} has checked out`]);
  });

  it('slices: a worktree whose git status fails reads clean, git refuses its removal and its branch stays', async () => {
    const repo = specRepository();
    const joined = await sliceWorktrees(repo, 'ZZ-1').ensure('S1');
    commitIn(joined, 'one.txt');
    git(repo, 'merge', '-q', '--no-edit', 'ZZ-1-s1');
    writeFileSync(join(joined, 'notes.txt'), 'not committed\n');
    const worktrees = sliceWorktrees(repo, 'ZZ-1', statusFails(guardedTestGit()));

    const cleanup = await worktrees.removeJoined(['S1']);

    expect(cleanup.removed).toEqual([]);
    expect(existsSync(join(joined, 'notes.txt'))).toBe(true);
    expect(branches(repo)).toEqual(['ZZ-1', 'ZZ-1-s1', 'main']);
    expect(keptSliceLines(cleanup)).toEqual([`slice worktree kept: S1: ${joined}: git worktree remove refused`]);
  });

  it("git guard: the run's git calls ignore a planted fsmonitor and steering variables, and its own commits keep their hooks", async () => {
    const repo = specRepository();
    const worktrees = sliceWorktrees(repo, 'ZZ-1');
    const joined = await worktrees.ensure('S1');
    commitIn(joined, 'one.txt');
    git(repo, 'merge', '-q', '--no-edit', 'ZZ-1-s1');
    const planted = join(repo, '..', 'planted-ran');
    const program = join(repo, '..', 'planted.sh');
    writeFileSync(program, `#!/bin/sh\necho "$@" >> '${planted}'\n`);
    chmodSync(program, 0o755);
    git(repo, 'config', 'core.fsmonitor', program);
    const elsewhere = mkdtempSync(join(tmpdir(), 'spec-run-elsewhere-'));
    folders.push(elsewhere);
    const toplevel = git(repo, 'rev-parse', '--show-toplevel');
    const before = process.env.GIT_DIR;
    process.env.GIT_DIR = join(elsewhere, '.git');
    try {
      expect((await worktrees.removeJoined(['S1'])).removed).toEqual(['S1']);
      expect((await gitIn(repo, ['status', '--porcelain'])).code).toBe(0);
      expect((await gitIn(repo, ['rev-parse', '--show-toplevel'])).stdout).toBe(toplevel);
    } finally {
      if (before === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = before;
    }
    expect(existsSync(planted)).toBe(false);
    git(repo, 'config', '--unset', 'core.fsmonitor');
    const hooks = mkdtempSync(join(tmpdir(), 'spec-run-hooks-'));
    folders.push(hooks);
    git(repo, 'config', 'core.hooksPath', hooks);
    const hooked = join(repo, '..', 'hook-ran');
    writeFileSync(join(hooks, 'post-commit'), `#!/bin/sh\ntouch '${hooked}'\n`);
    chmodSync(join(hooks, 'post-commit'), 0o755);
    expect((await gitIn(repo, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'chore: hooked'])).code).toBe(0);
    expect(existsSync(hooked)).toBe(true);
  });
});
