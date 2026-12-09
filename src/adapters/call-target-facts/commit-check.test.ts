import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideCall } from '../../processes/spec-flow/rules/index.ts';
import { COMMIT_CHECK, callPolicy, policyPlace } from './call-policy.fixture.ts';
import { startCommitRules } from './index.ts';

function committer() {
  const place = policyPlace();
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  execFileSync('git', ['init', '-q', place.worktree], { env });
  execFileSync('git', ['-C', place.worktree, 'remote', 'add', 'origin', 'https://github.com/acme/print-date.git'], { env });
  const policy = callPolicy(place, { allow: ['Bash(git commit *)', 'Bash(git push *)', 'Bash(printf * > *)'] });
  return { place, decide: (command: string) => decideCall('Bash', { command }, policy) };
}

describe('callback: commit', () => {
  it('callback: commit: any unique prefix of --no-verify, and -n, is refused', () => {
    const { decide } = committer();
    for (const flag of ['--no-veri', '--no-verif', '--no-v', '-n', '-an']) {
      expect(decide(`git commit ${flag} -m 'feat: good'`)).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('--no-verify') });
    }
    expect(decide("git commit --no-edit --amend -m 'feat: good'")).toEqual({ kind: 'pass' });
  });

  it('callback: commit: a message the check cannot read asks', () => {
    const { decide } = committer();
    const unread = [
      "git commit -m \"$(printf 'bad title')\"",
      "printf 'bad title\\n' > m.txt && git commit -F m.txt",
      'git commit -F -',
      'git commit --file=-',
      'git commit -C HEAD',
      'git commit -c HEAD',
      'git commit --amend --no-edit',
      'git commit --reuse-message=HEAD',
      'git commit --reedit-message HEAD',
      'git commit -t template.txt',
      'git commit',
      'git commit -m "$TITLE"',
      'git commit -m "$(cat <<EOF\nfeat: $(id)\nEOF\n)"',
    ];
    expect(unread.map((command) => `${decide(command).kind} ${command}`)).toEqual(unread.map((command) => `ask ${command}`));
  });

  it('callback: commit: core.hooksPath set on the command line or through GIT_CONFIG is refused on commit and push', () => {
    const { decide } = committer();
    const refused = [
      "git -c core.hooksPath=/dev/null commit -m 'feat: good'",
      "git -c core.hookspath=/dev/null commit -m 'feat: good'",
      "git --config-env=core.hooksPath=HOOKS commit -m 'feat: good'",
      "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m 'feat: good'",
      "GIT_CONFIG_PARAMETERS=\"'core.hooksPath'='/dev/null'\" git commit -m 'feat: good'",
      'git -c core.hooksPath=/dev/null push origin ZZ-1',
      'GIT_CONFIG_GLOBAL=/tmp/x git push origin ZZ-1',
    ];
    expect(refused.map((command) => `${decide(command).kind} ${command}`)).toEqual(refused.map((command) => `refuse ${command}`));
    expect(decide('git push origin ZZ-1')).toEqual({ kind: 'pass' });
  });

  it('callback: commit: -S takes only an attached key, so the message after it is still checked', () => {
    const { decide } = committer();
    expect(decide("git commit -S -m 'bad title'")).toMatchObject({ kind: 'refuse' });
    expect(decide("git commit -S -m 'feat: good'")).toEqual({ kind: 'pass' });
  });

  it('callback: commit: the check runs from the copy read at the start, so a later edit of the file changes nothing', () => {
    const folder = mkdtempSync(join(tmpdir(), 'spec-run-check-copy-'));
    const check = join(folder, 'commit-msg');
    writeFileSync(check, "#!/bin/sh\ngrep -q '^feat: ' \"$1\" || { echo 'not feat' >&2; exit 1; }\n");
    const rules = startCommitRules({ check, body: false, trailers: false, noVerify: false });
    writeFileSync(check, '#!/bin/sh\nexit 0\n');
    const policy = callPolicy(policyPlace(), { allow: ['Bash(git commit *)'], commits: rules });
    expect(decideCall('Bash', { command: "git commit -m 'fix: other'" }, policy)).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('not feat') });
    expect(decideCall('Bash', { command: "git commit -m 'feat: good'" }, policy)).toEqual({ kind: 'pass' });
    const missing = startCommitRules({ check: join(folder, 'no-such-check'), body: false, trailers: false, noVerify: false });
    writeFileSync(join(folder, 'no-such-check'), '#!/bin/sh\nexit 0\n');
    const late = callPolicy(policyPlace(), { allow: ['Bash(git commit *)'], commits: missing });
    expect(decideCall('Bash', { command: "git commit -m 'feat: good'" }, late)).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('is missing') });
    expect(startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }).script).toContain('Conventional Commits');
  });
});
