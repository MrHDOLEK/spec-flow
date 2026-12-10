import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { GitCommands } from '#lib/git-commands';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { gitIn, guardedTestGit } from './git-repository.fixture.ts';
import { GitVersionHistory, repoPlace, worktreeClose, worktreeOpen } from './index.ts';
import type { WorktreeUse } from './worktree-place.ts';

const BRANCH = 'ZZ-1';
const LOCKED_FOLDER = 'locked';
const SYSTEM_SLEEP = '/bin/sleep';
const NO_HOLDERS = (): WorktreeUse => ({ busy: [] });

type Scene = { root: string; main: string; worktree: string; git: GitCommands };

function git(dir: string, ...args: string[]): void {
  const answer = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
}

function repository(root: string): string {
  const main = join(root, 'app');
  spawnSync('git', ['init', '-q', '-b', 'main', main]);
  git(main, 'config', 'core.hooksPath', '/dev/null');
  mkdirSync(join(main, LOCKED_FOLDER));
  writeFileSync(join(main, 'README.md'), '# app\n');
  writeFileSync(join(main, LOCKED_FOLDER, 'kept.txt'), 'kept\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'chore: first');
  return main;
}

function scratchRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-close-'));
  onTestFinished(() => {
    for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
      if (name.endsWith(LOCKED_FOLDER)) chmodSync(join(root, name), 0o755);
    }
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

async function opened(): Promise<Scene> {
  const root = realpathSync(scratchRoot());
  const commands = guardedTestGit();
  const main = repository(root);
  const place = await worktreeOpen(commands, await repoPlace(commands, main), BRANCH);
  return { root, main, worktree: place.repo, git: commands };
}

function fileList(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).sort();
}

async function listedWorktrees(main: string): Promise<string> {
  return (await gitIn(main, ['worktree', 'list', '--porcelain'])).stdout;
}

async function halfRemoved(scene: Scene): Promise<string> {
  chmodSync(join(scene.worktree, LOCKED_FOLDER), 0o555);
  return (await worktreeClose(scene.git, scene.worktree, BRANCH, NO_HOLDERS)).text;
}

describe('worktree close', { timeout: PROCESS_TEST_MS }, () => {
  it('worktree close: the refusal names each holder as pid and command', async () => {
    const scene = await opened();
    const holders = (): WorktreeUse => ({ busy: [{ pid: 4242, command: 'zsh' }, { pid: 4250, command: 'node' }] });

    const answer = await worktreeClose(scene.git, scene.worktree, BRANCH, holders);

    expect(answer).toEqual({ closed: false, text: `worktree left: ${scene.worktree} is in use by 4242 (zsh), 4250 (node)` });
    expect(existsSync(join(scene.worktree, 'README.md'))).toBe(true);
  });

  it('worktree close: a holder that appears before the second listing stops the removal', async () => {
    const scene = await opened();
    const listings: string[] = [];
    const holders = (path: string): WorktreeUse => {
      listings.push(path);
      return listings.length === 1 ? { busy: [] } : { busy: [{ pid: 4242, command: 'zsh' }] };
    };

    const answer = await worktreeClose(scene.git, scene.worktree, BRANCH, holders);

    expect(answer).toEqual({ closed: false, text: `worktree left: ${scene.worktree} is in use by 4242 (zsh)` });
    expect(listings).toEqual([scene.worktree, scene.worktree]);
    expect(await listedWorktrees(scene.main)).toContain(`worktree ${scene.worktree}\n`);
  });

  it('worktree close: a worktree where git status fails is refused', async () => {
    const scene = await opened();
    const statusFails: GitCommands = {
      run: (args, place) => (args[0] === 'status' ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: index file corrupt\n' }) : scene.git.run(args, place)),
    };

    const answer = await worktreeClose(statusFails, scene.worktree, BRANCH, NO_HOLDERS);

    expect(answer).toEqual({ closed: false, text: `worktree left: ${scene.worktree}, because git status fails: fatal: index file corrupt` });
    expect(await listedWorktrees(scene.main)).toContain(`worktree ${scene.worktree}\n`);
  });

  it('worktree close: a worktree that git marks prunable is refused and no file goes', async () => {
    const scene = await opened();
    rmSync(join(scene.worktree, '.git'));
    const before = fileList(scene.worktree);

    const answer = await worktreeClose(scene.git, scene.main, BRANCH, NO_HOLDERS);

    expect(answer.closed).toBe(false);
    expect(answer.text).toContain(`worktree left: ${scene.worktree} is marked prunable by git`);
    expect(fileList(scene.worktree)).toEqual(before);
  });

  it('worktree close: a failed removal prints half removed and a later close deletes nothing', async () => {
    const scene = await opened();

    const first = await halfRemoved(scene);
    const before = fileList(scene.worktree);
    const second = await worktreeClose(scene.git, scene.main, BRANCH, NO_HOLDERS);

    expect(first).toBe(`half removed: ${scene.worktree}`);
    expect(second).toEqual({ closed: false, text: `worktree left: ${scene.worktree} has no worktree entry` });
    expect(fileList(scene.worktree)).toEqual(before);
    expect(before).toContain(join(LOCKED_FOLDER, 'kept.txt'));
  });

  it('worktree close: a removal that git refuses keeps its entry and is not called half removed', async () => {
    const scene = await opened();
    git(scene.main, 'worktree', 'lock', scene.worktree);

    const answer = await worktreeClose(scene.git, scene.worktree, BRANCH, NO_HOLDERS);

    expect(answer.closed).toBe(false);
    expect(answer.text).toContain('cannot remove a locked working tree');
    expect(answer.text).not.toContain('half removed');
    expect(await listedWorktrees(scene.main)).toContain(`worktree ${scene.worktree}\n`);
  });

  it('worktree close: a repo path that is not a git work tree is refused', async () => {
    const scene = await opened();
    await halfRemoved(scene);
    const before = fileList(scene.worktree);

    const answer = await worktreeClose(scene.git, scene.worktree, BRANCH, NO_HOLDERS);

    expect(answer).toEqual({ closed: false, text: `worktree left: ${scene.worktree} is not a git work tree` });
    expect(fileList(scene.worktree)).toEqual(before);
  });

  it('worktree close: a folder at the named path with no entry is refused', async () => {
    const root = realpathSync(scratchRoot());
    const main = repository(root);
    const named = join(root, `app-${BRANCH}`);
    mkdirSync(named);
    writeFileSync(join(named, 'left.txt'), 'left\n');

    const answer = await worktreeClose(guardedTestGit(), main, BRANCH, NO_HOLDERS);

    expect(answer).toEqual({ closed: false, text: `worktree left: ${named} has no worktree entry` });
    expect(fileList(named)).toEqual(['left.txt']);
  });

  it('worktree close: a slice removal with a holder is refused', async () => {
    const main = repository(scratchRoot());
    const slice = `${main}-${BRANCH}-s1`;
    const history = new GitVersionHistory(guardedTestGit());
    await history.addWorkingCopy(main, `${BRANCH}-s1`, slice);
    const holder = spawn(SYSTEM_SLEEP, ['60'], { cwd: slice, stdio: 'ignore' });
    onTestFinished(async () => {
      const exited = new Promise((resolve) => holder.once('exit', resolve));
      holder.kill('SIGKILL');
      await exited;
    });
    await sleep(500);

    const refusal = await history.removeWorkingCopy(main, slice);

    expect(refusal).toBe(`worktree left: ${slice} is in use by ${holder.pid} (sleep)`);
    expect(existsSync(join(slice, 'README.md'))).toBe(true);
  });
});
