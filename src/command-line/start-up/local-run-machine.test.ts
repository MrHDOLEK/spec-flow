import { describe, expect, it } from 'vitest';
import type { TerminalHosts } from '#adapters/terminal-panels';
import { SecretRedactor } from '#lib/secret-redaction';
import { specFlow } from '#processes/spec-flow/dsl';
import { type LocalRunControl, type LocalRunDeps, LocalRunMachine } from './local-run-machine.ts';
import { wiringAdapters } from './wiring-adapters.ts';

const ADAPTERS = await wiringAdapters();

const NO_HOSTS: TerminalHosts = { runOpened: async () => {}, stepStarted: async () => {} };

function runMachine(hosts: TerminalHosts = NO_HOSTS): LocalRunMachine {
  const deps = { adapters: ADAPTERS, policy: { home: '/nowhere', claudeHome: '/nowhere' }, redactor: new SecretRedactor(), hosts: () => hosts, processes: { children: () => [] } } as unknown as LocalRunDeps;
  const control = { specId: 'ZZ-4', now: () => new Date(), notice: () => {} } as unknown as LocalRunControl;
  return new LocalRunMachine(deps, control, specFlow);
}

function shownPane(hosts: TerminalHosts): Promise<boolean> {
  const place = { specId: 'ZZ-4', actor: 'analyst', step: 'work' };
  return runMachine(hosts).stepShown(true, place, { ...place, label: 'analyst' });
}

describe('desk usage', () => {
  it("desk usage: the cost of the desk joins the run's API-price estimate", () => {
    const machine = runMachine();

    machine.costed({ type: 'result', total_cost_usd: 0.12, result: 'the desk read your line' });

    expect(machine.activityLines('head', [])).toContain('API-price estimate so far: $0.12');
  });
});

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
