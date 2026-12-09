import { parsedArguments } from '../../lib/command-help/index.ts';
import { lockHolder } from '../../lib/folder-lock/index.ts';
import { lockPathOf } from '../../core/process-engine/api/index.ts';
import { type RunSnapshot, type RunStore, statusLine } from '../../processes/spec-flow/api/index.ts';
import type { RunClaims } from '../start-up/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';
import { SPEC_ID_ARGUMENT } from './start.ts';

const spec: CliCommandSpec = {
  name: 'abandon',
  group: 'Run a spec',
  headline: 'End the open run of a spec, so that a new run can start.',
  description:
    'Ends a suspended, interrupted or failed run without a close. The run then no longer holds the spec, and spec-run start begins a new run. A run that is still running stays as it is.',
  arguments: [SPEC_ID_ARGUMENT],
  examples: [{ command: 'spec-run abandon AG-9', description: 'End the open run of AG-9.' }],
};

type RunLock = { taken: true; release: () => void } | { taken: false; owner: number };

function runLock(claims: RunClaims, specId: string): RunLock {
  const lock = lockPathOf(claims.lockFolder, specId);
  const token = `${specId}-abandon-${process.pid}`;
  if (!claims.opening.take(lock, token)) return { taken: false, owner: lockHolder(lock) };
  return { taken: true, release: () => claims.opening.release(lock, token) };
}

function lockHeldLine(specId: string, owner: number): string {
  const holder = Number.isInteger(owner) ? `pid ${owner}` : 'another process';
  return `${specId}: ${holder} holds the run lock. Stop it first.`;
}

async function endedRun(specId: string, store: RunStore, claims: RunClaims, deps: CliDeps): Promise<number> {
  const latest = await store.latest(specId);
  if (latest === undefined || !claims.opening.holds(latest)) {
    deps.warn(`${specId}: no open run`);
    return EXIT.failed;
  }
  if (claims.opening.statusOf(latest) === 'running') {
    deps.warn(`${specId}: the run is running in pid ${latest.pid}. Stop it first.`);
    return EXIT.failed;
  }
  const ended: RunSnapshot = { ...latest, status: 'ended' };
  await store.save(ended);
  deps.print(statusLine(ended, ended.status));
  return EXIT.done;
}

async function abandon(args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = formedId(oneId(parsed.positionals, 'abandon'), 'abandon');
  const claims = deps.claims();
  const lock = runLock(claims, specId);
  if (!lock.taken) {
    deps.warn(lockHeldLine(specId, lock.owner));
    return EXIT.failed;
  }
  try {
    return await endedRun(specId, deps.store(), claims, deps);
  } finally {
    lock.release();
  }
}

export const command: CliCommand = { spec, run: abandon };
