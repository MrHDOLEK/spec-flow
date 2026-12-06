import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CallPolicy, decideCall } from '../actor-callbacks/call-decision.ts';
import { COMMIT_CHECK } from '../actor-callbacks/callback-run.fixture.ts';
import { startCommitRules } from '../actor-callbacks/commit-check.ts';
import type { ActorProfile, PathPlaces } from '../flow-contracts/actor-profile.ts';
import { ACTOR_NAMES } from '../run-configuration/configuration-schema.ts';
import { actorProfile, loadConfiguration } from '../run-configuration/run-configuration.ts';
import { urlTargetsOf } from './launch-plan.ts';
import { placedProfile, policyPaths } from './profile-places.ts';

type TraceCall = { actor: (typeof ACTOR_NAMES)[number]; source: string; command: string };

const REPOSITORY = join(import.meta.dirname, '..', '..', '..', '..');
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

function policy(profile: ActorProfile, at: Place, actor: string): CallPolicy {
  return {
    cwd: at['{worktree}'],
    home: at.home,
    allow: profile.allow,
    deny: profile.deny,
    ask: profile.ask,
    readPlaces: profile.sandbox.read,
    secretPaths: profile.sandbox.denyRead,
    policyPaths: policyPaths(at, at.home, join(REPOSITORY, 'workflow', 'spec-run')),
    domains: profile.sandbox.domains,
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    urlTargets: urlTargetsOf(actor),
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
    const profile = placedProfile(actorProfile(configuration, call.actor), at, at.home);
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
      const profile = placedProfile(actorProfile(configuration, actor), at, at.home);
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
