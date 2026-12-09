import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideCall } from '../../processes/spec-flow/rules/index.ts';
import { callPolicy, policyPlace } from './call-policy.fixture.ts';

const ANY = '*';
const DEEP = '**';

function secretPlace() {
  const place = policyPlace();
  const secrets = join(place.home, '.config', 'spec-run');
  mkdirSync(secrets, { recursive: true });
  writeFileSync(join(secrets, 'configure.env'), 'DUMMY=1\n');
  return place;
}

describe('callback: paths', () => {
  it('callback: paths: ~ in a path tool is the home', () => {
    const place = secretPlace();
    const policy = callPolicy(place);
    expect(decideCall('Read', { file_path: '~/.config/spec-run/configure.env' }, policy).kind).toBe('refuse');
    expect(decideCall('Grep', { pattern: 'DUMMY', path: '~/.config/spec-run' }, policy).kind).toBe('refuse');
    expect(decideCall('Glob', { pattern: `~/.config/spec-run/${ANY}` }, policy).kind).toBe('refuse');
    expect(decideCall('Glob', { pattern: `${place.home}/.config/spec-run/${ANY}` }, policy).kind).toBe('refuse');
    expect(decideCall('Edit', { file_path: '~/.config/spec-run/config.yaml', old_string: 'a', new_string: 'b' }, policy).kind).toBe('refuse');
  });

  it('callback: paths: a link in the worktree is checked where it points', () => {
    const place = secretPlace();
    symlinkSync(join(place.home, '.config', 'spec-run', 'configure.env'), join(place.worktree, 'innocent.txt'));
    symlinkSync(join(place.home, '.config'), join(place.worktree, 'config-link'));
    mkdirSync(join(place.home, 'private'));
    symlinkSync(join(place.home, 'private'), join(place.worktree, 'outside'));
    const policy = callPolicy(place, { allow: [`Edit(//${place.worktree.slice(1)}/${DEEP})`] });
    expect(decideCall('Read', { file_path: join(place.worktree, 'innocent.txt') }, policy).kind).toBe('refuse');
    expect(decideCall('Read', { file_path: join(place.worktree, 'config-link', 'spec-run', 'configure.env') }, policy).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(place.worktree, 'config-link', 'spec-run', 'new.env'), content: 'x' }, policy).kind).toBe('refuse');
    expect(decideCall('Edit', { file_path: join(place.worktree, 'outside', 'notes.md'), old_string: 'a', new_string: 'b' }, policy).kind).toBe('ask');
    expect(decideCall('Read', { file_path: join(place.worktree, 'outside', 'notes.md') }, policy).kind).toBe('ask');
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docs', 'new.md'), old_string: 'a', new_string: 'b' }, policy).kind).toBe('pass');
  });

  it('callback: paths: a rule with two slashes is absolute, and one with one slash is under the working folder', () => {
    const place = policyPlace();
    const one = callPolicy(place, { allow: [`Edit(/docs/${DEEP})`] });
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docs', 'a.md') }, one).kind).toBe('pass');
    expect(decideCall('Edit', { file_path: '/docs/a.md' }, one).kind).toBe('ask');
    const two = callPolicy(place, { allow: [`Edit(/${place.worktree}/docs/${DEEP})`] });
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docs', 'a.md') }, two).kind).toBe('pass');
  });

  it('callback: paths: the git folder parts that run code and the worktree .git file are policy paths', () => {
    const place = policyPlace();
    const git = join(place.repository, '.git');
    const policy = callPolicy(place, {
      allow: [`Edit(/${place.worktree}/${DEEP})`, `Write(/${place.worktree}/${DEEP})`, `Edit(/${place.repository}/${DEEP})`, `Write(/${place.repository}/${DEEP})`],
      policyPaths: [join(git, 'config'), join(git, 'hooks'), join(git, 'local-only'), join(git, 'worktrees', ANY, 'config.worktree'), join(place.worktree, '.git')],
    });
    expect(decideCall('Write', { file_path: join(place.worktree, '.git'), content: 'gitdir: /tmp/x' }, policy).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(git, 'local-only', 'pre-commit'), content: 'x' }, policy).kind).toBe('refuse');
    expect(decideCall('Edit', { file_path: join(git, 'config'), old_string: 'a', new_string: 'b' }, policy).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(git, 'worktrees', 'repo-ZZ-1', 'config.worktree'), content: 'x' }, policy).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(git, 'worktrees', 'repo-ZZ-1', 'HEAD'), content: 'x' }, policy).kind).toBe('pass');
    const nested = callPolicy(place, { allow: policy.allow, policyPaths: [join(place.worktree, DEEP, '.git'), join(git, 'modules')] });
    expect(decideCall('Write', { file_path: join(place.worktree, 'sub', '.git'), content: 'gitdir: /tmp/x' }, nested).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(place.worktree, 'a', 'b', '.git', 'hooks', 'pre-push'), content: 'x' }, nested).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(git, 'modules', 'sub', 'hooks', 'pre-push'), content: 'x' }, nested).kind).toBe('refuse');
    expect(decideCall('Write', { file_path: join(place.worktree, 'sub', 'gitignore'), content: 'x' }, nested).kind).toBe('pass');
  });

  it('callback: paths: a shell read in ~/.cache, ~/.npm or ~/.nvm outside the places the sandbox opens again is refused', () => {
    const place = policyPlace();
    const policy = callPolicy(place);
    const refused = [
      'cat ~/.cache/hl17/main-postgres.json',
      'ls $HOME/.npm/_logs',
      `head ${place.home}/.nvm/alias/default`,
      `cat \${HOME}/.cache/gh/x`,
      'ls ~/.cache',
      'grep -r token ~/.npm',
    ];
    expect(refused.map((command) => `${decideCall('Bash', { command }, policy).kind} ${command}`)).toEqual(refused.map((command) => `refuse ${command}`));
    const open = ['ls ~/.cache/nix', 'ls ~/.npm/_cacache/index-v5', 'ls ~/.nvm/versions/node', 'ls ~/.cachet'];
    expect(open.map((command) => `${decideCall('Bash', { command }, policy).kind} ${command}`)).toEqual(open.map((command) => `pass ${command}`));
  });

  it("callback: paths: the Claude home's settings and ~/.claude.json are secret to Read and closed to Edit", () => {
    const place = policyPlace();
    const claudeHome = join(place.home, '.claude');
    const files = [join(claudeHome, 'settings.json'), join(claudeHome, 'settings.local.json'), join(place.home, '.claude.json')];
    const policy = callPolicy(place, { secretPaths: [...callPolicy(place).secretPaths, ...files], policyPaths: [...callPolicy(place).policyPaths, ...files] });
    for (const file of files) {
      expect(decideCall('Read', { file_path: file }, policy).kind).toBe('refuse');
      expect(decideCall('Edit', { file_path: file, old_string: 'a', new_string: 'b' }, policy).kind).toBe('refuse');
    }
    expect(decideCall('Bash', { command: 'cat ~/.claude.json' }, policy).kind).toBe('refuse');
  });
});
