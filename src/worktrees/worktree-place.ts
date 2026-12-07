import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { FlowFailure } from '../flow-record/flow-failure.ts';
import { alignFileTables } from '../flow-record/markdown-table-file.ts';
import { type RepoPlace, branchTagOf, git } from '../flow-record/repo-place.ts';
import { fieldOf, linesOf, mapFrontmatter, readSpecLines, writeSpecLines } from '../flow-record/spec-file.ts';

export type WorktreeWord = 'worktree' | 'noworktree' | '';

export const DEDICATED_LINE = 'worktree: dedicated';

export function worktreeWanted(specRoot: string, word: WorktreeWord): boolean {
  if (word === 'worktree') return true;
  if (word === 'noworktree') return false;
  const readme = join(specRoot, 'README.md');
  return existsSync(readme) && linesOf(readFileSync(readme, 'utf8')).some((line) => /^- \*\*Worktree:\*\* *yes$/.test(line));
}

export function inLinkedWorktree(repo: string): boolean {
  const own = git(repo, ['rev-parse', '--absolute-git-dir']).stdout;
  const common = git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout;
  return own !== common;
}

export function worktreeOpen(place: RepoPlace, branch: string): RepoPlace {
  const tag = branchTagOf(branch);
  const path = join(dirname(place.repo), `${place.repoName}-${tag}`);
  const added = git(place.repo, ['worktree', 'add', '-q', '-b', branch, path]);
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

export function markDedicated(specPath: string): void {
  const lines = readSpecLines(specPath);
  if (lines.includes(DEDICATED_LINE)) return;
  writeSpecLines(
    specPath,
    mapFrontmatter(lines, (line) => (line.startsWith('mode: ') ? [line, DEDICATED_LINE] : [line])),
  );
}

function worktreeList(repo: string): string[] {
  return git(repo, ['worktree', 'list', '--porcelain'])
    .stdout.split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
}

export function mainCheckoutOf(repo: string): string {
  return worktreeList(repo)[0] ?? repo;
}

export function specWorktree(repo: string, id: string): string {
  for (const worktree of worktreeList(repo)) {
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

export function commitClosedSpec(path: string, specPath: string, id: string): string | undefined {
  if (!existsSync(specPath)) return undefined;
  alignFileTables(specPath);
  const spec = relative(path, specPath);
  if (!git(path, ['status', '--porcelain', '--', spec]).stdout) return undefined;
  const added = git(path, ['add', '--', spec]);
  if (added.code !== 0) return added.stderr || 'git add failed';
  const committed = git(path, ['commit', '-q', '-m', `docs(specs): close ${id}`, '--', spec]);
  if (committed.code === 0) return undefined;
  git(path, ['reset', '-q', '--', spec]);
  return committed.stderr || committed.stdout || 'git commit failed';
}

export function worktreeClose(repo: string, specPath: string): WorktreeCloseAnswer {
  const text = readFileSync(specPath, 'utf8');
  if (!linesOf(text).includes(DEDICATED_LINE)) return { closed: true, text: '' };
  const branch = fieldOf(text, 'branch');
  const listed = git(repo, ['worktree', 'list', '--porcelain']).stdout.split('\n');
  let current = '';
  let path = '';
  for (const line of listed) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length);
    if (line === `branch refs/heads/${branch}`) path = current;
  }
  const main = worktreeList(repo)[0] ?? '';
  if (!path || path === main) return { closed: true, text: '' };
  if (git(path, ['status', '--porcelain']).stdout) {
    return { closed: false, text: `worktree left: ${path} has uncommitted files` };
  }
  const busy = worktreeBusy(path);
  if (busy.length > 0) return { closed: false, text: `worktree left: ${path} is in use by ${busy.join(' ')}` };
  const kept = git(path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'docs/specs', 'docs/ADR']);
  for (const file of kept.stdout.split('\n').filter(Boolean)) {
    mkdirSync(dirname(join(main, file)), { recursive: true });
    copyFileSync(join(path, file), join(main, file));
  }
  const removed = git(main, ['worktree', 'remove', path]);
  if (removed.code !== 0) return { closed: false, text: removed.stderr };
  return { closed: true, text: `worktree removed: ${path}, branch ${branch} stays`, main };
}
