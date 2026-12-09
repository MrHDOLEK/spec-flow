import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { GitCommands } from '../../lib/git-commands/index.ts';
import { NodeTextFiles } from '../../lib/text-files/index.ts';
import { alignFileTables } from '../../processes/spec-flow/io/index.ts';
import { FlowFailure, type RepoPlace } from '../../processes/spec-flow/values/index.ts';
import { branchTagOf, gitAnswer } from './repo-place.ts';

export async function inLinkedWorktree(git: GitCommands, repo: string): Promise<boolean> {
  const own = (await gitAnswer(git, repo, ['rev-parse', '--absolute-git-dir'])).stdout;
  const common = (await gitAnswer(git, repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout;
  return own !== common;
}

export async function worktreeOpen(git: GitCommands, place: RepoPlace, branch: string): Promise<RepoPlace> {
  const tag = branchTagOf(branch);
  const path = join(dirname(place.repo), `${place.repoName}-${tag}`);
  const added = await gitAnswer(git, place.repo, ['worktree', 'add', '-q', '-b', branch, path]);
  if (added.code !== 0) throw new FlowFailure(`worktree not opened: ${added.stderr || `git worktree add ${branch} failed`}`);
  const hook = join(place.specRoot, 'README.md');
  const copied = join(path, 'docs', 'specs', 'README.md');
  if (existsSync(hook) && !existsSync(copied)) {
    mkdirSync(dirname(copied), { recursive: true });
    copyFileSync(hook, copied);
  }
  return {
    ...place,
    repo: path,
    branch,
    branchTag: tag,
    specRoot: place.specRootOverride || join(path, 'docs', 'specs'),
  };
}

async function worktreeList(git: GitCommands, repo: string): Promise<string[]> {
  return (await gitAnswer(git, repo, ['worktree', 'list', '--porcelain'])).stdout
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
}

export async function mainCheckoutOf(git: GitCommands, repo: string): Promise<string> {
  return (await worktreeList(git, repo))[0] ?? repo;
}

export async function specWorktree(git: GitCommands, repo: string, id: string): Promise<string> {
  for (const worktree of await worktreeList(git, repo)) {
    let names: string[];
    try {
      names = readdirSync(join(worktree, 'docs', 'specs'));
    } catch {
      continue;
    }
    if (names.some((name) => name.startsWith(`${id}-`) && name.endsWith('.md'))) return worktree;
  }
  return '';
}

function parentOf(pid: number): number | undefined {
  const answer = spawnSync('ps', ['-o', 'ppid=', '-p', String(pid)], { encoding: 'utf8' });
  const parent = Number((answer.stdout ?? '').trim());
  return Number.isInteger(parent) && parent > 0 ? parent : undefined;
}

export function worktreeBusy(path: string): number[] {
  const keep = new Set<number>();
  for (let pid: number | undefined = process.pid; pid !== undefined && pid > 1; pid = parentOf(pid)) keep.add(pid);
  const listed = spawnSync('lsof', ['-d', 'cwd', '-Fpn'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const busy: number[] = [];
  let pid = 0;
  for (const line of (listed.stdout ?? '').split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    if (line.startsWith('n')) {
      const cwd = line.slice(1);
      if ((cwd === path || cwd.startsWith(`${path}/`)) && !keep.has(pid)) busy.push(pid);
    }
  }
  return busy;
}

export type WorktreeCloseAnswer = { closed: boolean; text: string; main?: string };

export async function commitClosedSpec(git: GitCommands, path: string, specPath: string, id: string): Promise<string | undefined> {
  if (!existsSync(specPath)) return undefined;
  alignFileTables(new NodeTextFiles(), specPath);
  const spec = relative(path, specPath);
  if (!(await gitAnswer(git, path, ['status', '--porcelain', '--', spec])).stdout) return undefined;
  const added = await gitAnswer(git, path, ['add', '--', spec]);
  if (added.code !== 0) return added.stderr || 'git add failed';
  const committed = await gitAnswer(git, path, ['commit', '-q', '-m', `docs(specs): close ${id}`, '--', spec]);
  if (committed.code === 0) return undefined;
  await gitAnswer(git, path, ['reset', '-q', '--', spec]);
  return committed.stderr || committed.stdout || 'git commit failed';
}

export async function worktreeClose(git: GitCommands, repo: string, branch: string | undefined): Promise<WorktreeCloseAnswer> {
  if (branch === undefined) return { closed: true, text: '' };
  const listed = (await gitAnswer(git, repo, ['worktree', 'list', '--porcelain'])).stdout.split('\n');
  let current = '';
  let path = '';
  for (const line of listed) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length);
    if (line === `branch refs/heads/${branch}`) path = current;
  }
  const main = (await worktreeList(git, repo))[0] ?? '';
  if (!path || path === main) return { closed: true, text: '' };
  if ((await gitAnswer(git, path, ['status', '--porcelain'])).stdout) {
    return { closed: false, text: `worktree left: ${path} has uncommitted files` };
  }
  const busy = worktreeBusy(path);
  if (busy.length > 0) return { closed: false, text: `worktree left: ${path} is in use by ${busy.join(' ')}` };
  const kept = await gitAnswer(git, path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'docs/specs', 'docs/ADR']);
  for (const file of kept.stdout.split('\n').filter(Boolean)) {
    mkdirSync(dirname(join(main, file)), { recursive: true });
    copyFileSync(join(path, file), join(main, file));
  }
  const removed = await gitAnswer(git, main, ['worktree', 'remove', path]);
  if (removed.code !== 0) return { closed: false, text: removed.stderr };
  return { closed: true, text: `worktree removed: ${path}, branch ${branch} stays`, main };
}
