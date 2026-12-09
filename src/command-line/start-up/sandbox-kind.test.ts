import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTOR_NAMES, agentProfile, environmentValues, loadConfiguration } from '#adapters/settings-files';
import { BROWSING_ROLE, MODEL_RUNNER, RESEARCH_ROLES, RESEARCH_RUNNERS } from '#processes/research/api';
import { researchProfiles } from './research-launch.ts';

const RESEARCH_NAMES = { runners: RESEARCH_RUNNERS, roles: RESEARCH_ROLES, modelRunner: MODEL_RUNNER, browsingRole: BROWSING_ROLE };

type Machine = { home: string; repository: string };

function machine(userText: string): Machine {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-sandbox-kind-'));
  const home = join(root, 'home');
  const repository = join(root, 'repository');
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  mkdirSync(join(repository, '.git'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), userText);
  return { home, repository };
}

function loaded({ home, repository }: Machine, env: Record<string, string> = {}) {
  return loadConfiguration({ home, cwd: repository, env: { HOME: home, ...env } }).configuration;
}

function profileKinds(at: Machine): Record<string, string> {
  const configuration = loaded(at);
  const actors = ACTOR_NAMES.map((actor) => [actor, agentProfile(configuration, actor)] as const);
  const research = researchProfiles(configuration, RESEARCH_NAMES).map(({ role, profile }) => [`research ${role}`, profile] as const);
  return Object.fromEntries([...actors, ...research].map(([name, { sandbox }]) => [name, `${sandbox.kind} from ${sandbox.kindFrom}`]));
}

function refusalOf(load: () => unknown): string {
  try {
    load();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'loaded';
}

describe('sandbox kind', () => {
  it('sandbox kind: the machine kind reaches every profile that names none', () => {
    const at = machine('sandbox:\n  kind: host\n');

    const kinds = profileKinds(at);

    expect(Object.keys(kinds)).toHaveLength(10);
    expect(new Set(Object.values(kinds))).toEqual(new Set(['host from machine']));
  });

  it('sandbox kind: a profile kind from the user file wins', () => {
    const at = machine('sandbox:\n  kind: host\nactors:\n  developer:\n    sandbox:\n      kind: local\n');

    const kinds = profileKinds(at);

    const { developer, ...others } = kinds;
    expect(developer).toBe('local from profile');
    expect(new Set(Object.values(others))).toEqual(new Set(['host from machine']));
  });

  it('sandbox kind: a repository file or the environment cannot set a kind', () => {
    const at = machine('# none\n');
    const repositoryFile = join(at.repository, '.spec-run.yaml');
    const sandboxVariables = { SPEC_RUN_SANDBOX: 'host', SPEC_RUN_SANDBOX_KIND: 'host', SANDBOX_KIND: 'host' };

    const refusals = ['sandbox:\n  kind: host\n', 'actors:\n  developer:\n    sandbox:\n      kind: host\n'].map((text) => {
      writeFileSync(repositoryFile, text);
      return refusalOf(() => loaded(at));
    });
    writeFileSync(repositoryFile, '# none\n');
    const fromEnvironment = agentProfile(loaded(at, sandboxVariables), 'developer').sandbox;

    expect(refusals).toEqual([expect.stringContaining('sandbox.kind: repository files may only narrow'), expect.stringContaining('actors.developer.sandbox.kind: repository files may only narrow')]);
    expect(environmentValues(sandboxVariables)).toEqual([]);
    expect([fromEnvironment.kind, fromEnvironment.kindFrom]).toEqual(['local', 'machine']);
  });
});
