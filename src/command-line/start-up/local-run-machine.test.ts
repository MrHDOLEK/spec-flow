import { describe, expect, it } from 'vitest';
import type { TerminalHosts } from '#adapters/terminal-panels';
import { SecretRedactor } from '#lib/secret-redaction';
import { specFlow } from '#processes/spec-flow/dsl';
import { type LocalRunControl, type LocalRunDeps, LocalRunMachine } from './local-run-machine.ts';
import { wiringAdapters } from './wiring-adapters.ts';

const ADAPTERS = await wiringAdapters();

function shownPane(hosts: TerminalHosts): Promise<boolean> {
  const deps = { adapters: ADAPTERS, policy: { home: '/nowhere', claudeHome: '/nowhere' }, redactor: new SecretRedactor(), hosts: () => hosts } as unknown as LocalRunDeps;
  const control = { specId: 'ZZ-4', now: () => new Date(), notice: () => {} } as unknown as LocalRunControl;
  const place = { specId: 'ZZ-4', actor: 'analyst', step: 'work' };
  return new LocalRunMachine(deps, control, specFlow).stepShown(true, place, { ...place, label: 'analyst' });
}

describe('quiet pane', () => {
  it("quiet pane: the run machine reports the step as shown in a pane when the host opens the agent's pane, and only then", async () => {
    const hosts = (pane?: boolean): TerminalHosts => ({
      runOpened: async () => {},
      stepStarted: async () => {},
      ...(pane === undefined ? {} : { agentStarted: async () => pane }),
    });

    const shown = [await shownPane(hosts(true)), await shownPane(hosts(false)), await shownPane(hosts())];

    expect(shown).toEqual([true, false, false]);
  });
});
