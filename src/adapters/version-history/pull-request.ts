import { spawnSync } from 'node:child_process';
import { VAULT_KEY_NAME } from '../../processes/spec-flow/values/index.ts';
import { childEnvironment } from '../../lib/child-environment/index.ts';
import type { GitCommands } from '../../lib/git-commands/index.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RepoPlace } from '../../processes/spec-flow/values/index.ts';
import { type GitAnswer, gitAnswer, gitCommonDir, onDefaultBranch } from './repo-place.ts';

export type PullRequestText = { title: string; body: string };

type RepoView = { visibility: string; defaultBranch: string };

const PUSHABLE_VISIBILITY = new Set(['PRIVATE', 'INTERNAL']);
const ALWAYS_DEFAULT = ['main', 'master'];
const GITHUB_HOST = 'github.com';
const REMOTE_URL = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/;

function gh(env: NodeJS.ProcessEnv, dir: string, args: string[]): GitAnswer {
  const answer = spawnSync('gh', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnvironment(env, undefined, [VAULT_KEY_NAME]) as NodeJS.ProcessEnv,
  });
  return { code: answer.status ?? 1, stdout: (answer.stdout ?? '').trim(), stderr: (answer.stderr ?? '').trim() };
}

function firstLine(text: string, fallback: string): string {
  return text.split('\n').find((line) => line.trim() !== '')?.trim() ?? fallback;
}

export function ghRepoOf(url: string): string | undefined {
  const match = REMOTE_URL.exec(url.trim());
  if (!match) return undefined;
  const [, host, owner, name] = match;
  return host === GITHUB_HOST ? `${owner}/${name}` : `${host}/${owner}/${name}`;
}

export function viewCommand(repo: string): string[] {
  return ['repo', 'view', repo, '--json', 'visibility,defaultBranchRef'];
}

function repoView(env: NodeJS.ProcessEnv, dir: string, repo: string): RepoView | undefined {
  const answer = gh(env, dir, viewCommand(repo));
  if (answer.code !== 0) return undefined;
  try {
    const parsed = JSON.parse(answer.stdout) as { visibility?: unknown; defaultBranchRef?: { name?: unknown } | null };
    return {
      visibility: typeof parsed.visibility === 'string' ? parsed.visibility : '',
      defaultBranch: typeof parsed.defaultBranchRef?.name === 'string' ? parsed.defaultBranchRef.name : '',
    };
  } catch {
    return undefined;
  }
}

function openPullRequestUrl(env: NodeJS.ProcessEnv, dir: string, repo: string, branch: string): string | undefined {
  const listed = gh(env, dir, ['pr', 'list', '--head', branch, '--repo', repo, '--json', 'url']);
  if (listed.code !== 0) return undefined;
  try {
    const found = JSON.parse(listed.stdout) as { url?: unknown }[];
    const url = Array.isArray(found) ? found[0]?.url : undefined;
    return typeof url === 'string' && url !== '' ? url : undefined;
  } catch {
    return undefined;
  }
}

export type PullRequestVerdict = { ok: boolean; message: string };

export async function autoPrCheck(git: GitCommands, place: RepoPlace): Promise<PullRequestVerdict> {
  const readme = join(place.specRoot, 'README.md');
  const hookSaysYes =
    existsSync(readme) && readFileSync(readme, 'utf8').split('\n').some((line) => /^- \*\*Auto PR:\*\* *yes$/.test(line));
  if (!hookSaysYes) return { ok: false, message: "no pull request: the project hook has no '- **Auto PR:** yes'" };
  if ((await gitAnswer(git, place.repo, ['remote', 'get-url', 'origin'])).code !== 0) {
    return { ok: false, message: `no pull request: ${place.repoName} has no origin` };
  }
  const common = await gitCommonDir(git, place.repo);
  if (common && existsSync(join(common, 'local-only', 'pre-push'))) {
    return { ok: false, message: `no pull request: ${place.repoName} runs in local-only mode` };
  }
  if (await onDefaultBranch(git, place)) return { ok: false, message: `no pull request: ${place.branch} is the default branch` };
  return { ok: true, message: '' };
}

export async function openPullRequest(git: GitCommands, env: NodeJS.ProcessEnv, place: RepoPlace, text: PullRequestText): Promise<string> {
  const verdict = await autoPrCheck(git, place);
  if (!verdict.ok) return verdict.message;
  const url = (await gitAnswer(git, place.repo, ['config', '--get', 'remote.origin.url'])).stdout;
  const repo = ghRepoOf(url);
  if (!repo) return `no pull request: origin's URL '${url}' names no repository that gh can read`;
  const pushUrl = (await gitAnswer(git, place.repo, ['remote', 'get-url', '--push', 'origin'])).stdout;
  if (ghRepoOf(pushUrl) !== repo) {
    return `no pull request: origin pushes to '${pushUrl}', which is not ${repo} that gh reads: ${place.branch} is not pushed`;
  }
  const shown = `gh ${viewCommand(repo).join(' ')}`;
  const view = repoView(env, place.repo, repo);
  if (!view || !PUSHABLE_VISIBILITY.has(view.visibility)) {
    return `no pull request: ${shown} printed ${view?.visibility || 'nothing'}. A public repository, or one whose visibility is unknown, waits for the owner: ${place.branch} is not pushed`;
  }
  if (!view.defaultBranch) return `no pull request: ${shown} named no default branch: ${place.branch} is not pushed`;
  if (place.branch === view.defaultBranch || ALWAYS_DEFAULT.includes(place.branch)) {
    return `no pull request: ${place.branch} is the default branch of ${repo}, or main or master: it is not pushed`;
  }
  const ref = `refs/heads/${place.branch}`;
  const ahead = await gitAnswer(git, place.repo, ['rev-list', '--count', `refs/heads/${view.defaultBranch}..${ref}`]);
  if (ahead.code === 0 && ahead.stdout === '0') return `no pull request: ${place.branch} has no commit ahead of ${view.defaultBranch}`;
  const pushed = await gitAnswer(git, place.repo, ['push', '-q', '-u', 'origin', `${ref}:${ref}`]);
  if (pushed.code !== 0) return `no pull request: git push -u origin ${ref}:${ref} failed: ${firstLine(pushed.stderr, 'no message')}`;
  const open = openPullRequestUrl(env, place.repo, repo, place.branch);
  if (open) return `pull request: ${open}, already open`;
  const created = gh(env, place.repo, ['pr', 'create', '--repo', repo, '--head', place.branch, '--title', text.title, '--body', text.body]);
  if (created.code !== 0) return `no pull request: gh pr create failed: ${firstLine(created.stderr, 'no message')}`;
  return `pull request: ${created.stdout.split('\n').at(-1) ?? ''}`;
}
