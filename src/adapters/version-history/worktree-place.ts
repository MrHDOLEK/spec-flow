import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { GitCommands } from '#lib/git-commands';
import { NodeTextFiles } from '#lib/text-files';
import { alignFileTables } from '#processes/spec-flow/io';
import { FlowFailure, type RepoPlace } from '#processes/spec-flow/values';
import { branchTagOf, gitAnswer } from './repo-place.ts';

export async function inLinkedWorktree(git: GitCommands, repo: string): Promise<boolean> {
  const own = (await gitAnswer(git, repo, ['rev-parse', '--absolute-git-dir'])).stdout;
  const common = (await gitAnswer(git, repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout;
  return own !== common;
}

function namedWorktreePath(main: string, branch: string): string {
  return join(dirname(main), `${basename(main)}-${branchTagOf(branch)}`);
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

const ENTRY_LINE = 'worktree ';
const BRANCH_LINE = 'branch refs/heads/';
const PRUNABLE_MARK = 'prunable';

type WorktreeEntry = { readonly path: string; branch?: string; prunable?: string };

async function worktreeEntries(git: GitCommands, repo: string): Promise<WorktreeEntry[]> {
  const entries: WorktreeEntry[] = [];
  for (const line of (await gitAnswer(git, repo, ['worktree', 'list', '--porcelain'])).stdout.split('\n')) {
    if (line.startsWith(ENTRY_LINE)) entries.push({ path: line.slice(ENTRY_LINE.length) });
    const last = entries.at(-1);
    if (last === undefined) continue;
    if (line.startsWith(BRANCH_LINE)) last.branch = line.slice(BRANCH_LINE.length);
    if (line === PRUNABLE_MARK || line.startsWith(`${PRUNABLE_MARK} `)) last.prunable = line.slice(PRUNABLE_MARK.length).trim();
  }
  return entries;
}

async function worktreeList(git: GitCommands, repo: string): Promise<string[]> {
  return (await worktreeEntries(git, repo)).map(({ path }) => path);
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

const LISTER = 'lsof';
const LISTER_ARGUMENTS = ['-n', '-P', '-Fpcn'];
const LISTER_FOLDER = '/';
const LISTING_BUFFER = 64 * 1024 * 1024;
const PROCESS_FOLDERS = '/proc';
const PROCESS_ID = /^\d+$/;

type OpenName = { readonly pid: number; readonly command: string; readonly name: string };

type WorktreeHolder = { readonly pid: number; readonly command: string };

export type WorktreeUse = { readonly busy: readonly WorktreeHolder[] } | { readonly refused: string };

type HolderCheck = (path: string) => WorktreeUse;

function listedNames(listed: string): OpenName[] {
  const names: OpenName[] = [];
  let pid = 0;
  let command = '';
  for (const line of listed.split('\n')) {
    if (line.startsWith('p')) {
      pid = Number(line.slice(1));
      command = '';
    }
    if (line.startsWith('c')) command = line.slice(1);
    if (line.startsWith('n')) names.push({ pid, command, name: line.slice(1) });
  }
  return names;
}

function folderEntries(folder: string): string[] | undefined {
  try {
    return readdirSync(folder);
  } catch {
    return undefined;
  }
}

function linkTarget(path: string): string[] {
  try {
    return [readlinkSync(path)];
  } catch {
    return [];
  }
}

function commandName(processFolder: string): string {
  try {
    return readFileSync(join(processFolder, 'comm'), 'utf8').trim();
  } catch {
    return '';
  }
}

function folderNames(processFolders: string): OpenName[] | undefined {
  return folderEntries(processFolders)
    ?.filter((name) => PROCESS_ID.test(name))
    .flatMap((name) => {
      const processFolder = join(processFolders, name);
      const descriptors = join(processFolder, 'fd');
      const command = commandName(processFolder);
      const targets = [...linkTarget(join(processFolder, 'cwd')), ...(folderEntries(descriptors) ?? []).flatMap((descriptor) => linkTarget(join(descriptors, descriptor)))];
      return targets.map((target) => ({ pid: Number(name), command, name: target }));
    });
}

function listerWorked(listed: SpawnSyncReturns<string>): boolean {
  return listed.error === undefined && listed.signal === null && (listed.status === 0 || (listed.stdout ?? '') !== '');
}

function pathForms(path: string): string[] {
  try {
    const real = realpathSync(path);
    return real === path ? [path] : [path, real];
  } catch {
    return [path];
  }
}

function closerAndAncestors(): Set<number> {
  const closer = new Set<number>();
  for (let pid: number | undefined = process.pid; pid !== undefined && pid > 1; pid = parentOf(pid)) closer.add(pid);
  return closer;
}

export function worktreeBusy(path: string, lister = LISTER, processFolders = PROCESS_FOLDERS): WorktreeUse {
  const listed = spawnSync(lister, LISTER_ARGUMENTS, { cwd: LISTER_FOLDER, encoding: 'utf8', maxBuffer: LISTING_BUFFER });
  const names = listerWorked(listed) ? listedNames(listed.stdout ?? '') : folderNames(processFolders);
  if (names === undefined) return { refused: `worktree left: ${path}, because ${lister} does not work and ${processFolders} cannot be read, so no check shows whether a process uses it` };
  const forms = pathForms(path);
  const closer = closerAndAncestors();
  const holders = new Map<number, string>();
  for (const { pid, command, name } of names) {
    const inside = forms.some((form) => name === form || name.startsWith(`${form}/`));
    if (inside && !closer.has(pid) && !holders.has(pid)) holders.set(pid, command);
  }
  return { busy: [...holders].map(([pid, command]) => ({ pid, command })) };
}

export function holderRefusal(path: string, use: WorktreeUse): string | undefined {
  if ('refused' in use) return use.refused;
  if (use.busy.length === 0) return undefined;
  return `worktree left: ${path} is in use by ${use.busy.map(({ pid, command }) => `${pid} (${command})`).join(', ')}`;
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

function pathPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

function left(reason: string): WorktreeCloseAnswer {
  return { closed: false, text: `worktree left: ${reason}` };
}

function copyKeptFiles(path: string, main: string, kept: string): void {
  for (const file of kept.split('\n').filter(Boolean)) {
    mkdirSync(dirname(join(main, file)), { recursive: true });
    copyFileSync(join(path, file), join(main, file));
  }
}

export async function worktreeClose(git: GitCommands, repo: string, branch: string | undefined, holders: HolderCheck = worktreeBusy): Promise<WorktreeCloseAnswer> {
  if (branch === undefined) return { closed: true, text: '' };
  if ((await gitAnswer(git, repo, ['rev-parse', '--show-toplevel'])).code !== 0) return left(`${repo} is not a git work tree`);
  const entries = await worktreeEntries(git, repo);
  const main = entries[0]?.path ?? '';
  const entry = entries.find((candidate) => candidate.branch === branch);
  if (entry === undefined) {
    const named = namedWorktreePath(main, branch);
    return main && pathPresent(named) ? left(`${named} has no worktree entry`) : { closed: true, text: '' };
  }
  const path = entry.path;
  if (path === main) return { closed: true, text: '' };
  if (entry.prunable !== undefined) return left(`${path} is marked prunable by git${entry.prunable ? `: ${entry.prunable}` : ''}`);
  const status = await gitAnswer(git, path, ['status', '--porcelain']);
  if (status.code !== 0) return left(`${path}, because git status fails: ${status.stderr || `exit ${status.code}`}`);
  if (status.stdout) return left(`${path} has uncommitted files`);
  const firstListing = holderRefusal(path, holders(path));
  if (firstListing !== undefined) return { closed: false, text: firstListing };
  copyKeptFiles(path, main, (await gitAnswer(git, path, ['ls-files', '--others', '--ignored', '--exclude-standard', '--', 'docs/specs', 'docs/ADR'])).stdout);
  const secondListing = holderRefusal(path, holders(path));
  if (secondListing !== undefined) return { closed: false, text: secondListing };
  const removed = await gitAnswer(git, main, ['worktree', 'remove', path]);
  if (removed.code === 0) return { closed: true, text: `worktree removed: ${path}, branch ${branch} stays`, main };
  const listedAfter = await worktreeList(git, main);
  if (!listedAfter.includes(path) && pathPresent(path)) return { closed: false, text: `half removed: ${path}` };
  return { closed: false, text: removed.stderr || removed.stdout || 'git worktree remove failed' };
}
