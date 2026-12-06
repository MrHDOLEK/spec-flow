import { loadConfiguration } from '../../run-configuration/run-configuration.ts';
import { runLaunchPolicy } from '../run-launch-policy.ts';
import type { RunControlDeps, RunSshAgents } from './run-control.ts';
import { SecretRedactor } from '../../secret-redaction/secret-redaction.ts';

export type StandInRunDeps = Pick<RunControlDeps, 'taskMinutes' | 'sshAgents' | 'sshKey' | 'policy' | 'progress' | 'hosts' | 'languages' | 'redactor' | 'now'>;

export const QUIET_SSH_AGENTS: RunSshAgents = {
  start: async () => '',
  stop: async () => {},
  stopAll: async () => {},
  stopStale: async () => [],
};

export function standInRunDeps(folder: string): StandInRunDeps {
  const { configuration } = loadConfiguration({ home: folder, cwd: folder, env: {} });
  return {
    taskMinutes: 60,
    sshAgents: QUIET_SSH_AGENTS,
    sshKey: async (name) => {
      throw new Error(`the stand-in run reads no SSH key: ${name}`);
    },
    policy: runLaunchPolicy({ configuration, env: {}, home: folder, repository: folder, tmpRoot: folder }),
    progress: { event: () => {}, hold: () => {}, release: () => {} },
    hosts: () => ({ runOpened: async () => {}, stepStarted: async () => {} }),
    languages: { owner: 'en', record: 'en', knowledge: 'en' },
    redactor: new SecretRedactor(),
    now: () => new Date(),
  };
}
