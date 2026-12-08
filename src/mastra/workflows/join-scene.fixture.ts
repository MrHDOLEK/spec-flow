import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import { EXIT } from '../../cli.ts';
import { ghStandIn, repoViewJson } from '../../adapters/version-history/gh-stand-in.fixture.ts';
import { ACTORS } from '../../flow-record/note-format.ts';
import { notePath } from '../../flow-record/notes.ts';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { quietGit, type VaultScene, vaultScene } from './vault-scene.fixture.ts';

export const TICKET = 'Tickets/ZZ-1-print-the-date';
export const CARD = `[[${TICKET}/_index|ZZ-1 · Print the date]]`;
const scenes: VaultScene[] = [];

export function scene(): VaultScene {
  const made = vaultScene();
  scenes.push(made);
  return made;
}

export function cleanScenes(): void {
  vi.unstubAllEnvs();
  for (const made of scenes.splice(0)) made.cleanUp();
}

export function autoPrScene(visibility: string): { s: VaultScene; ghLog: string; remote: string } {
  const s = scene();
  const hook = join(s.repo, 'docs', 'specs', 'README.md');
  writeFileSync(hook, `${readFileSync(hook, 'utf8')}- **Auto PR:** yes\n`);
  quietGit(s.repo, ['commit', '-q', '-am', 'auto pr']);
  const { log, remote } = ghStandIn(s.root, s.repo, repoViewJson(visibility));
  return { s, ghLog: log, remote };
}

export async function acceptedThroughFinalReview(s: VaultScene, cwd?: string): Promise<void> {
  const where = cwd ? { cwd } : {};
  const started = await s.cli(['start', 'ZZ-1'], where);
  expect(started.err[0]).toMatch(/^ZZ-1: suspended at final-review: /);
  expect(started.code).toBe(EXIT.suspended);
  const resumed = await s.cli(['resume', 'ZZ-1'], { ...where, terminal: new ScriptedTerminal([{ key: 'accept', words: 'yes' }]) });
  expect(resumed.err).toEqual([]);
  expect(resumed.code).toBe(EXIT.done);
}

export async function opened(s: VaultScene, ...flags: string[]): Promise<string[]> {
  expect((await s.cli(['board', 'init'])).out).toEqual(['board scaffolded in vault Manager']);
  const answer = await s.cli(['new', 'ZZ-1', 'Print', 'the', 'date', ...flags]);
  expect(answer.err).toEqual([]);
  expect(answer.code).toBe(EXIT.done);
  return answer.out[0]?.split('\n') ?? [];
}

export function specPath(s: VaultScene, repo = s.repo): string {
  return join(repo, 'docs', 'specs', 'ZZ-1-print-the-date.md');
}

export function count(text: string, words: string): number {
  return text.split('\n').filter((line) => line.includes(words)).length;
}

export function allNotes(s: VaultScene): string {
  return ACTORS.filter((actor) => existsSync(join(s.vault, notePath(TICKET, actor))))
    .map((actor) => s.note(TICKET, actor))
    .join('\n');
}
