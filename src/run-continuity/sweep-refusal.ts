import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { loadConfiguration, notesFolderOf } from '#adapters/settings-files';
import { obsidianVaultFolder } from '#adapters/notes-vault-plugin';
import { runStatePlaces } from '#processes/spec-flow/values';
import { xdgFolders } from '#lib/xdg-folders';

type SweepTarget = { readonly home: string; readonly repo: string; readonly env: NodeJS.ProcessEnv };

type OwnerPlaces = { readonly home: string; readonly env: NodeJS.ProcessEnv };

function caseBlindRealPath(path: string): string {
  const missing: string[] = [];
  let place = resolve(path);
  for (;;) {
    try {
      return join(realpathSync(place), ...missing).toLowerCase();
    } catch {
      const parent = dirname(place);
      if (parent === place) return resolve(path).toLowerCase();
      missing.unshift(basename(place));
      place = parent;
    }
  }
}

function overlapping(one: string, other: string): boolean {
  const [first, second] = [caseBlindRealPath(one), caseBlindRealPath(other)];
  return first === second || first.startsWith(`${second}${sep}`) || second.startsWith(`${first}${sep}`);
}

function ownerNotesPlaces(owner: OwnerPlaces): string[] {
  const { configuration } = loadConfiguration({ home: owner.home, cwd: owner.home, env: owner.env });
  const vault = obsidianVaultFolder(owner.env, owner.home, configuration.notes.vault);
  return configuration.notes.backend === 'folder' ? [notesFolderOf(configuration.notes, owner.home), vault] : [vault];
}

export function sweepRefusal(target: SweepTarget, owner: OwnerPlaces): string | undefined {
  if (caseBlindRealPath(runStatePlaces(xdgFolders(target.env, target.home).state).store) === caseBlindRealPath(runStatePlaces(xdgFolders(owner.env, owner.home).state).store)) return `${target.home} holds the live store`;
  const { notes } = loadConfiguration({ home: target.home, cwd: target.repo, env: target.env }).configuration;
  if (notes.backend !== 'folder') return `the notes backend of ${target.home} is ${notes.backend}, not folder`;
  const folder = notesFolderOf(notes, target.home);
  const vault = ownerNotesPlaces(owner).find((place) => overlapping(folder, place));
  return vault ? `the notes folder ${folder} overlaps the owner's vault ${vault}` : undefined;
}
