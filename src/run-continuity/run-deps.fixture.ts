import { loadConfiguration } from '../adapters/settings-files/index.ts';
import { runLaunchPolicy, wiringAdapters } from '../command-line/start-up/index.ts';
import type { LocalRunDeps } from '../command-line/start-up/index.ts';
import type { RunSshAgents } from '../processes/spec-flow/io/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { processObjects, type RunClaims, runClaims } from '../command-line/start-up/index.ts';

export type StandInRunDeps = Pick<LocalRunDeps, 'taskMinutes' | 'sshAgents' | 'sshKey' | 'policy' | 'progress' | 'hosts' | 'languages' | 'redactor' | 'adapters'> & { claims: RunClaims };

const ADAPTERS = await wiringAdapters();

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
    policy: runLaunchPolicy({ configuration, env: {}, home: folder, repository: folder, tmpRoot: folder }, ADAPTERS),
    progress: { event: () => {}, hold: () => {}, release: () => {} },
    hosts: () => ({ runOpened: async () => {}, stepStarted: async () => {} }),
    languages: { owner: 'en', record: 'en', knowledge: 'en' },
    redactor: new SecretRedactor(),
    claims: runClaims(processObjects(), folder),
    adapters: ADAPTERS,
  };
}
