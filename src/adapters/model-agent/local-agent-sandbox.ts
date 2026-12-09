import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectIsolation, IsolationUnavailableError, LocalSandbox } from '@mastra/core/workspace';
import type { Environment } from '#lib/child-environment';
import { runSeatbeltProfile } from './seatbelt-profile.ts';

export const ACCEPTED_RISK_LINE = 'accepted risk: Mastra agent reads host files';
export const RUN_TMP_FOLDER = 'spec-run';
export const AGENT_TMP_FOLDER = 'agent-tmp';
export const SEATBELT_FOLDER = 'seatbelt';

const PRIVATE_FOLDER = 0o700;
const SHARED_TMP = '/tmp';
const CLAUDE_TMP_PREFIX = 'claude-';

export type AgentPlaces = {
  worktree: string;
  gitFolder: string;
  stateFolder: string;
  specId: string;
  owner: string;
  tmp: string;
  writes: readonly string[];
  denyWrites: readonly string[];
  browserProfile?: string | undefined;
};

export type LocalSandboxChoice = { sandbox: LocalSandbox; writeDenies: string[]; readsHostFiles: boolean };

export function claudeTmpRoot(): string {
  return join(realpathSync(SHARED_TMP), `${CLAUDE_TMP_PREFIX}${process.getuid?.() ?? 0}`);
}

export function localWriteDenies(places: AgentPlaces): string[] {
  return [
    places.gitFolder,
    join(places.worktree, '.git'),
    join(realpathSync(tmpdir()), RUN_TMP_FOLDER),
    claudeTmpRoot(),
    ...places.denyWrites,
    ...(places.browserProfile ? [places.browserProfile] : []),
  ];
}

function privateFolder(path: string): string {
  mkdirSync(path, { recursive: true, mode: PRIVATE_FOLDER });
  return path;
}

export function agentTmpFolder(stateFolder: string, specId: string, owner: string): string {
  return mkdtempSync(join(privateFolder(join(stateFolder, AGENT_TMP_FOLDER)), `${specId}-${owner}-`));
}

export function localAgentSandbox(places: AgentPlaces, env: Environment, detected: ReturnType<typeof detectIsolation> = detectIsolation()): LocalSandboxChoice {
  if (detected.backend === 'none') throw new IsolationUnavailableError(detected.backend, detected.message);
  const writeDenies = localWriteDenies(places);
  const readWritePaths = [...new Set([places.tmp, ...places.writes])];
  const profilePath = join(privateFolder(join(places.stateFolder, SEATBELT_FOLDER)), `${places.specId}-${places.owner}.sb`);
  if (detected.backend === 'seatbelt') writeFileSync(profilePath, runSeatbeltProfile(places.worktree, { readOnly: true, readWritePaths, denyWritePaths: writeDenies }), { mode: 0o600 });
  const sandbox = new LocalSandbox({
    workingDirectory: places.worktree,
    isolation: detected.backend,
    env: { ...env, TMPDIR: places.tmp },
    nativeSandbox: {
      allowNetwork: false,
      readOnly: true,
      readWritePaths,
      denyWritePaths: writeDenies,
      ...(detected.backend === 'seatbelt' ? { seatbeltProfilePath: profilePath } : {}),
    },
  });
  return { sandbox, writeDenies: [...writeDenies, profilePath], readsHostFiles: detected.backend === 'seatbelt' };
}

export function hostAgentSandbox(places: AgentPlaces, env: Environment): LocalSandboxChoice {
  const sandbox = new LocalSandbox({ workingDirectory: places.worktree, isolation: 'none', env: { ...env, TMPDIR: places.tmp } });
  return { sandbox, writeDenies: localWriteDenies(places), readsHostFiles: false };
}
