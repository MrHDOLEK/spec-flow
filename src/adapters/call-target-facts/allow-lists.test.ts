import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideCall, placedProfile, policyPaths } from '../../processes/spec-flow/rules/index.ts';
import { COMMIT_CHECK, SYSTEM_CALL_FACTS } from './call-policy.fixture.ts';
import { startCommitRules } from './index.ts';
import type { AgentProfile, PathPlaces } from '../../core/process-engine/values/index.ts';
import type { CallPolicy } from '../../processes/spec-flow/values/index.ts';
import { ACTOR_NAMES, agentProfile, loadConfiguration } from '../settings-files/index.ts';
import { urlTargetsOf } from '../../processes/spec-flow/rules/index.ts';
import { INSTALL_ROOT } from '../../lib/install-root/index.ts';

type TraceCall = { actor: (typeof ACTOR_NAMES)[number]; source: string; command: string };

const REPOSITORY = INSTALL_ROOT;
const TRACE: TraceCall[] = JSON.parse(readFileSync(join(import.meta.dirname, 'trace-commands.fixture.json'), 'utf8'));
const ASKS_LEFT = 17;

type Place = PathPlaces & { home: string };

function place(): Place {
  const root = mkdtempSync(join(tmpdir(), 'spec-run-allow-'));
  const folders = {
    home: join(root, 'home'),
    '{tmp}': join(root, 'tmp'),
    '{worktree}': join(root, 'spec-run-gate'),
    '{repository}': join(root, 'spec-run-gate'),
    '{git}': join(root, 'spec-run-gate', '.git'),
    '{notes}': join(root, 'notes'),
  };
  for (const folder of Object.values(folders)) mkdirSync(folder, { recursive: true });
  return folders;
}

function policy(profile: AgentProfile, at: Place, actor: string): CallPolicy {
  return {
    cwd: at['{worktree}'],
    home: at.home,
    allow: profile.allow,
    deny: profile.deny,
    ask: profile.ask,
    readPlaces: profile.sandbox.read,
    secretPaths: profile.sandbox.denyRead,
    policyPaths: policyPaths(at, at.home, REPOSITORY),
    domains: profile.sandbox.domains,
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    urlTargets: urlTargetsOf(actor),
    facts: SYSTEM_CALL_FACTS,
  };
}

function placedCommand(command: string, at: Place): string {
  return command.replaceAll('{worktree}', at['{worktree}']).replaceAll('{tmp}', at['{tmp}']).replaceAll('{home}', at.home);
}

type Decided = { actor: string; kind: 'ask' | 'refuse' };

function undecided(withLists: boolean): Decided[] {
  const at = place();
  const { configuration } = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} });
  return TRACE.flatMap((call): Decided[] => {
    const profile = placedProfile(agentProfile(configuration, call.actor), at, at.home);
    const chosen = withLists ? profile : { ...profile, allow: [] };
    const decision = decideCall('Bash', { command: placedCommand(call.command, at) }, policy(chosen, at, call.actor));
    return decision.kind === 'pass' ? [] : [{ actor: call.actor, kind: decision.kind }];
  });
}

function perActor(calls: Decided[], kind: Decided['kind']): Record<string, number> {
  return Object.fromEntries(ACTOR_NAMES.map((actor) => [actor, calls.filter((call) => call.actor === actor && call.kind === kind).length]));
}

function total(calls: Decided[], kind: Decided['kind']): number {
  return calls.filter((call) => call.kind === kind).length;
}

describe('profile: allow lists', () => {
  it('profile: allow lists: kill and pkill ask in every profile', () => {
    const { configuration } = loadConfiguration({ home: join(REPOSITORY, 'no-home'), cwd: '/', env: {} });
    const at = place();
    const asked = ACTOR_NAMES.flatMap((actor) => {
      const profile = placedProfile(agentProfile(configuration, actor), at, at.home);
      return ['kill 4242', 'kill -9 -1', 'pkill -f node'].map((command) => `${actor} ${decideCall('Bash', { command }, policy(profile, at, actor)).kind} ${command}`);
    });
    expect(asked.filter((line) => !line.includes(' ask '))).toEqual([]);
  });


  it('profile: allow lists: the ZZ-1 trace Bash calls ask the owner at most ASKS_LEFT times with the default allow lists', () => {
    const before = undecided(false);
    const after = undecided(true);
    console.log(
      JSON.stringify({
        calls: TRACE.length,
        asksBefore: total(before, 'ask'),
        asksAfter: total(after, 'ask'),
        refused: total(after, 'refuse'),
        asksPerActor: perActor(after, 'ask'),
        refusedPerActor: perActor(after, 'refuse'),
      }),
    );
    expect(total(after, 'ask')).toBeLessThan(total(before, 'ask'));
    expect(total(after, 'ask')).toBeLessThanOrEqual(ASKS_LEFT);
    expect(total(after, 'refuse')).toBe(total(before, 'refuse'));
  });
});
