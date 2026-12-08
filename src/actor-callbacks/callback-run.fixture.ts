import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WordsInbox } from '../core/process-engine/operators/index.ts';
import type { OperatorFlags, ToldWords } from '../core/process-engine/values/index.ts';
import { loadConfiguration } from '../adapters/settings-files/index.ts';
import { type OwnerTerminal, PromptQueue } from '../owner-prompts/prompt-queue.ts';
import { suspendLine, type Suspension } from '../run-stops/named-stops.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import type { CallPolicy } from './call-decision.ts';
import { startCommitRules } from './commit-check.ts';
import type { PermissionGateRun } from './owner-permission.ts';
import type { TakingInbox } from './told-words.ts';
import { installPath } from '../lib/install-root/index.ts';

export const COMMIT_CHECK = installPath('commit-check', 'commit-msg');

export type CallbackRun = PermissionGateRun & { queue: PromptQueue; redactor: SecretRedactor; lines: string[]; grants: Set<string>; first(): Suspension | undefined };

export function ownerTerminal(answer: 'allow' | 'deny' | 'never'): OwnerTerminal {
  return {
    present: true,
    close: () => {},
    choose: () => new Promise(() => {}),
    allowOrDeny: (_permission, _minutes, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        if (answer !== 'never') resolve(answer);
      }),
  };
}

export function shippedOperators(): OperatorFlags {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-operators-'));
  return loadConfiguration({ home: folder, cwd: folder, env: {} }).configuration.engine.operators;
}

export function callbackRun(answer: 'allow' | 'deny' | 'never', permissionMinutes = 10): CallbackRun {
  const lines: string[] = [];
  const grants = new Set<string>();
  let first: Suspension | undefined;
  return {
    queue: new PromptQueue({ terminal: ownerTerminal(answer), permissionMinutes }),
    redactor: new SecretRedactor(),
    operators: shippedOperators(),
    lines,
    grants,
    first: () => first,
    async noteLog(noteActor, line) {
      lines.push(`${noteActor}: ${line}`);
    },
    async suspend(noteActor, suspension) {
      if (first) return;
      first = suspension;
      lines.push(`${noteActor}: ${suspendLine(suspension)}`);
    },
    takeGrant(sessionId, hash) {
      return grants.delete(`${sessionId} ${hash}`);
    },
  };
}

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
    ...extra,
  };
}

export function inboxOf(words: Record<string, string[]>): WordsInbox & TakingInbox & { deliveredHashes: string[] } {
  const waiting = new Map<string, ToldWords[]>(
    Object.entries(words).map(([actor, list]) => [actor, list.map((text, index) => ({ actor, words: text, hash: `h${index + 1}` }))]),
  );
  const deliveredHashes: string[] = [];
  return {
    deliveredHashes,
    tell: async (actor, text) => {
      const told = { actor, words: text, hash: `h${(waiting.get(actor)?.length ?? 0) + 1}` };
      waiting.set(actor, [...(waiting.get(actor) ?? []), told]);
      return told;
    },
    waiting: (actor) => waiting.get(actor) ?? [],
    take: (actor) => {
      const taken = waiting.get(actor) ?? [];
      waiting.set(actor, []);
      return taken;
    },
    delivered: async (told) => {
      deliveredHashes.push(told.hash);
      waiting.set(
        told.actor,
        (waiting.get(told.actor) ?? []).filter((entry) => entry.hash !== told.hash),
      );
    },
  };
}
