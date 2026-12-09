import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { callJudge } from '../../processes/spec-flow/rules/index.ts';
import type { CallPolicy } from '../../processes/spec-flow/values/index.ts';
import type { CallJudge } from '../../processes/spec-flow/values/index.ts';
import { gitRead } from '../version-history/index.ts';
import { installPath } from '../../lib/install-root/index.ts';
import { startCommitRules } from './commit-rules.ts';
import { systemCallFacts } from './system-call-facts.ts';

export const COMMIT_CHECK = installPath('commit-check', 'commit-msg');

export const SYSTEM_CALL_FACTS = systemCallFacts(gitRead);

export type PolicyPlace = { home: string; worktree: string; repository: string; tmp: string; notes: string };

export function policyPlace(root = mkdtempSync(join(tmpdir(), 'spec-run-callback-'))): PolicyPlace {
  const place = {
    home: join(root, 'home'),
    worktree: join(root, 'repo-ZZ-1'),
    repository: join(root, 'repo'),
    tmp: join(root, 'tmp'),
    notes: join(root, 'notes'),
  };
  for (const folder of Object.values(place)) mkdirSync(folder, { recursive: true });
  return place;
}

export function callPolicy(place: PolicyPlace, extra: Partial<CallPolicy> = {}): CallPolicy {
  return {
    cwd: place.worktree,
    home: place.home,
    allow: [],
    deny: ['Bash(git push --force *)', 'Bash(git push * --no-verify*)'],
    ask: ['Bash(gh pr merge *)'],
    readPlaces: [place.worktree, place.repository, place.tmp],
    secretPaths: [join(place.home, '.config', 'spec-run'), join(place.home, '.ssh'), place.notes],
    policyPaths: [
      join(place.home, '.config', 'spec-run'),
      join(place.worktree, '.claude'),
      join(place.worktree, '.mcp.json'),
      join(place.worktree, '.spec-run.yaml'),
    ],
    domains: ['github.com', 'registry.npmjs.org'],
    commits: startCommitRules({ check: COMMIT_CHECK, body: false, trailers: false, noVerify: false }),
    urlTargets: 'ask',
    facts: SYSTEM_CALL_FACTS,
    ...extra,
  };
}

export function callJudgeOf(place: PolicyPlace, extra: Partial<CallPolicy> = {}): CallJudge {
  return callJudge(callPolicy(place, extra));
}
