import { loadConfiguration } from '#adapters/settings-files';
import { standInPlacesText } from '#adapters/settings-files/machine-places.fixture.ts';
import { join } from 'node:path';
import { runLaunchPolicy, wiringAdapters } from '#command-line/start-up';
import type { LocalRunDeps } from '#command-line/start-up';
import type { RunSshAgents } from '#processes/spec-flow/io';
import { SecretRedactor } from '#lib/secret-redaction';
import { processObjects, type RunClaims, runClaims } from '#command-line/start-up';

export type StandInRunDeps = Pick<LocalRunDeps, 'taskMinutes' | 'sshAgents' | 'sshKey' | 'policy' | 'progress' | 'hosts' | 'languages' | 'redactor' | 'adapters'> & { claims: RunClaims };

const ADAPTERS = await wiringAdapters();

export const QUIET_SSH_AGENTS: RunSshAgents = {
  start: async () => '',
  stop: async () => {},
  stopAll: async () => {},
  stopStale: async () => [],
};

export function standInRunDeps(folder: string): StandInRunDeps {
  const { configuration } = loadConfiguration({ home: folder, cwd: folder, env: {} }, { userText: standInPlacesText(folder, join(folder, 'notes')) });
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
