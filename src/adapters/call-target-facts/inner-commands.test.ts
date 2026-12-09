import { describe, expect, it } from 'vitest';
import { decideCall } from '../../processes/spec-flow/rules/index.ts';
import { callPolicy, policyPlace } from './call-policy.fixture.ts';

const WIDE = ['Bash(bash *)', 'Bash(sh *)', 'Bash(zsh *)', 'Bash(git commit *)', 'Bash(git status *)'];

function decide(command: string) {
  return decideCall('Bash', { command }, callPolicy(policyPlace(), { allow: WIDE })).kind;
}

describe('callback: inner commands', () => {
  it('callback: inner commands: the deny rules, the ask rules and the run refusals see the -c string of bash, sh and zsh', () => {
    const cases: [string, string][] = [
      ["bash -c 'git push --force origin main'", 'refuse'],
      ["bash -c 'gh pr merge 7 --admin'", 'ask'],
      ["bash -c \"git commit -m 'bad title'\"", 'refuse'],
      ["bash -c 'spec-run config set x y'", 'refuse'],
      ["bash -c 'ps -Eww -p 1'", 'refuse'],
      ["bash -c 'ps eww 1'", 'refuse'],
      ["bash -c 'op read op://vault/item/field'", 'refuse'],
      ["sh -ec 'git push --force origin main'", 'refuse'],
      ["zsh -lc 'git push --force origin main'", 'refuse'],
      ["bash -x -o pipefail -c 'git push --force origin main'", 'refuse'],
      ["bash --norc -c 'git push --force origin main' name", 'refuse'],
      ["/bin/bash -c \"sh -c 'git push --force origin main'\"", 'refuse'],
      ["cd /x && bash -c 'echo $(git push --force origin main)'", 'refuse'],
    ];
    expect(cases.map(([command]) => `${decide(command)} ${command}`)).toEqual(cases.map(([command, kind]) => `${kind} ${command}`));
  });

  it('callback: inner commands: eval words are read as a command', () => {
    expect(decide("eval \"git commit -m 'bad title'\"")).toBe('refuse');
    expect(decide("eval 'git push --force origin main'")).toBe('refuse');
    expect(decide("eval gh pr merge 7")).toBe('ask');
  });

  it('callback: inner commands: a -c string that does not parse, or that the run cannot know, asks', () => {
    expect(decide("bash -c 'echo \"open'")).toBe('ask');
    expect(decide('bash -c "$(cat script.txt)"')).toBe('ask');
    expect(decide("eval \"$(printf 'x')\"")).toBe('ask');
  });

  it('callback: inner commands: a clean -c string and a script file still pass under the allow rule', () => {
    expect(decide("bash -c 'git status --short'")).toBe('pass');
    expect(decide("bash -c 'echo ok'")).toBe('pass');
    expect(decide('bash test.sh')).toBe('pass');
  });

  it('callback: inner commands: the text checks run before the parse decides', () => {
    expect(decide('cat ~/.ssh/id_ed25519 "open')).toBe('refuse');
    expect(decide('unset SPEC_RUN_ACTOR; echo "open')).toBe('refuse');
    expect(decide('cat ~/.config/spec-run/configure.env "open')).toBe('refuse');
  });

  it('callback: inner commands: op is refused the way spec-run is', () => {
    const analyst = callPolicy(policyPlace());
    expect(decideCall('Bash', { command: 'op read op://vault/item/field' }, analyst)).toEqual({
      kind: 'refuse',
      reason: 'op is the secret store; an actor never calls it',
    });
    expect(decideCall('Bash', { command: '/opt/homebrew/bin/op item list' }, analyst).kind).toBe('refuse');
    expect(decideCall('Bash', { command: 'ls ops' }, analyst).kind).toBe('pass');
  });
});
