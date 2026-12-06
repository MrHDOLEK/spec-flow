import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';

export const ORIGIN_URL = 'git@github.com:acme/print-date.git';

export type GhStandIn = { log: string; remote: string };

const STUB_GH = [
  '#!/bin/sh',
  'printf "%s | %s\\n" "$PWD" "$*" >> "$GH_LOG"',
  'if [ "$1 $2" = "repo view" ]; then [ -n "$GH_VIEW" ] || exit 1; printf "%s\\n" "$GH_VIEW"; exit 0; fi',
  'if [ "$1 $2" = "pr list" ]; then printf "%s\\n" "${GH_PRS:-[]}"; exit 0; fi',
  'if [ "$1 $2" = "pr create" ]; then echo https://example.invalid/pull/7; exit 0; fi',
  'exit 1',
  '',
].join('\n');

export function repoViewJson(visibility: string, defaultBranch = 'main'): string {
  return visibility ? JSON.stringify({ defaultBranchRef: { name: defaultBranch }, visibility }) : '';
}

function quiet(dir: string, args: string[]): void {
  const answer = spawnSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`git ${args.join(' ')}: ${answer.stderr}`);
}

export function ghStandIn(root: string, repo: string, view: string): GhStandIn {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'gh'), STUB_GH);
  chmodSync(join(bin, 'gh'), 0o755);
  const log = join(root, 'gh.log');
  writeFileSync(log, '');
  vi.stubEnv('PATH', `${bin}:${process.env.PATH ?? ''}`);
  vi.stubEnv('GH_LOG', log);
  vi.stubEnv('GH_VIEW', view);
  const remote = join(root, 'remote.git');
  quiet(root, ['init', '-q', '--bare', remote]);
  const ssh = join(bin, 'ssh-stand-in');
  writeFileSync(ssh, `#!/bin/sh\nexec git receive-pack '${remote}'\n`);
  chmodSync(ssh, 0o755);
  vi.stubEnv('GIT_SSH_COMMAND', ssh);
  quiet(repo, ['remote', 'add', 'origin', ORIGIN_URL]);
  return { log, remote };
}
