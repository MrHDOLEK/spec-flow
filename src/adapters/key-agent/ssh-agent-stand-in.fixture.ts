import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { stopHolding } from '#lib/spawned-programs/matching-programs.fixture.ts';
import type { SshTools } from './actor-ssh-agent.ts';

export type SshAgentStandIn = {
  readonly root: string;
  readonly state: string;
  readonly log: string;
  readonly tools: SshTools;
  stop(): Promise<void>;
};

function agentScript(log: string): string {
  return [
    '#!/bin/bash',
    `echo "$*" >> '${log}/agent.calls'`,
    'if [ "$1" = "-D" ]; then',
    '  case "$3" in *-slow.sock) trap \'sleep 2.5; rm -f "$3"; exit 0\' TERM ;; *) trap \'rm -f "$3"; exit 0\' TERM ;; esac',
    '  : > "$3"',
    '  echo "SSH_AUTH_SOCK=$3; export SSH_AUTH_SOCK;"',
    '  echo "echo Agent pid $$;"',
    '  while :; do sleep 1 & wait $!; done',
    'fi',
    'if [ "$3" = "--serve" ]; then',
    '  case "$2" in *-slow.sock) trap \'sleep 2.5; rm -f "$2"; exit 0\' TERM ;; *) trap \'rm -f "$2"; exit 0\' TERM ;; esac',
    '  : > "$2"',
    '  while :; do sleep 1 & wait $!; done',
    'fi',
    'nohup "$0" -a "$2" --serve > /dev/null 2>&1 &',
    'echo "SSH_AUTH_SOCK=$2; export SSH_AUTH_SOCK;"',
    'echo "SSH_AGENT_PID=$!; export SSH_AGENT_PID;"',
    'echo "echo Agent pid $!;"',
    '',
  ].join('\n');
}

function addScript(log: string): string {
  return [
    '#!/bin/bash',
    `echo "$* SOCK=$SSH_AUTH_SOCK" >> '${log}/add.calls'`,
    `env >> '${log}/add.env'`,
    'case "$SSH_AUTH_SOCK" in *-early.sock) echo "early exit" >&2; exit 1 ;; esac',
    `added='${log}/added-'"$(basename "$SSH_AUTH_SOCK")"`,
    'cat > "$added"',
    'if grep -q refused-key "$added"; then rm -f "$added"; echo "Error loading key \\"(stdin)\\": invalid format" >&2; exit 1; fi',
    'echo "Identity added: (stdin) (actor)" >&2',
    '',
  ].join('\n');
}

export function sshAgentStandIn(): SshAgentStandIn {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-ssh-')));
  const bin = join(root, 'bin');
  const state = join(root, 'state');
  const log = join(root, 'log');
  mkdirSync(bin);
  mkdirSync(state);
  mkdirSync(log);
  const sshAgent = join(bin, 'ssh-agent');
  const sshAdd = join(bin, 'ssh-add');
  writeFileSync(sshAgent, agentScript(log));
  writeFileSync(sshAdd, addScript(log));
  chmodSync(sshAgent, 0o755);
  chmodSync(sshAdd, 0o755);
  const standIn: SshAgentStandIn = {
    root,
    state,
    log,
    tools: { sshAgent, sshAdd },
    stop: async () => {
      await stopHolding([root]);
      rmSync(root, { recursive: true, force: true });
    },
  };
  onTestFinished(() => standIn.stop());
  return standIn;
}
