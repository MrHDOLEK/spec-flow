import { spawnSync } from 'node:child_process';
import { VAULT_KEY_NAME } from '../flow-contracts/actor-environment.ts';
import { childEnvironment } from '../lib/child-environment/index.ts';
import { git, type GitAnswer, type RepoPlace } from './repo-place.ts';
import { autoPrCheck } from './spec-progress.ts';

export type PullRequestText = { title: string; body: string };

type RepoView = { visibility: string; defaultBranch: string };

const PUSHABLE_VISIBILITY = new Set(['PRIVATE', 'INTERNAL']);
const ALWAYS_DEFAULT = ['main', 'master'];
const GITHUB_HOST = 'github.com';
const REMOTE_URL = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/;

function gh(dir: string, args: string[]): GitAnswer {
  const answer = spawnSync('gh', args, {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnvironment(process.env, undefined, [VAULT_KEY_NAME]) as NodeJS.ProcessEnv,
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

function repoView(dir: string, repo: string): RepoView | undefined {
  const answer = gh(dir, viewCommand(repo));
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

function openPullRequestUrl(dir: string, repo: string, branch: string): string | undefined {
  const listed = gh(dir, ['pr', 'list', '--head', branch, '--repo', repo, '--json', 'url']);
  if (listed.code !== 0) return undefined;
  try {
    const found = JSON.parse(listed.stdout) as { url?: unknown }[];
    const url = Array.isArray(found) ? found[0]?.url : undefined;
    return typeof url === 'string' && url !== '' ? url : undefined;
  } catch {
    return undefined;
  }
}

export function openPullRequest(place: RepoPlace, text: PullRequestText): string {
  const verdict = autoPrCheck(place);
  if (!verdict.ok) return verdict.message;
  const url = git(place.repo, ['config', '--get', 'remote.origin.url']).stdout;
  const repo = ghRepoOf(url);
  if (!repo) return `no pull request: origin's URL '${url}' names no repository that gh can read`;
  const pushUrl = git(place.repo, ['remote', 'get-url', '--push', 'origin']).stdout;
  if (ghRepoOf(pushUrl) !== repo) {
    return `no pull request: origin pushes to '${pushUrl}', which is not ${repo} that gh reads: ${place.branch} is not pushed`;
  }
  const shown = `gh ${viewCommand(repo).join(' ')}`;
  const view = repoView(place.repo, repo);
  if (!view || !PUSHABLE_VISIBILITY.has(view.visibility)) {
    return `no pull request: ${shown} printed ${view?.visibility || 'nothing'}. A public repository, or one whose visibility is unknown, waits for the owner: ${place.branch} is not pushed`;
  }
  if (!view.defaultBranch) return `no pull request: ${shown} named no default branch: ${place.branch} is not pushed`;
  if (place.branch === view.defaultBranch || ALWAYS_DEFAULT.includes(place.branch)) {
    return `no pull request: ${place.branch} is the default branch of ${repo}, or main or master: it is not pushed`;
  }
  const ref = `refs/heads/${place.branch}`;
  const ahead = git(place.repo, ['rev-list', '--count', `refs/heads/${view.defaultBranch}..${ref}`]);
  if (ahead.code === 0 && ahead.stdout === '0') return `no pull request: ${place.branch} has no commit ahead of ${view.defaultBranch}`;
  const pushed = git(place.repo, ['push', '-q', '-u', 'origin', `${ref}:${ref}`]);
  if (pushed.code !== 0) return `no pull request: git push -u origin ${ref}:${ref} failed: ${firstLine(pushed.stderr, 'no message')}`;
  const open = openPullRequestUrl(place.repo, repo, place.branch);
  if (open) return `pull request: ${open}, already open`;
  const created = gh(place.repo, ['pr', 'create', '--repo', repo, '--head', place.branch, '--title', text.title, '--body', text.body]);
  if (created.code !== 0) return `no pull request: gh pr create failed: ${firstLine(created.stderr, 'no message')}`;
  return `pull request: ${created.stdout.split('\n').at(-1) ?? ''}`;
}
