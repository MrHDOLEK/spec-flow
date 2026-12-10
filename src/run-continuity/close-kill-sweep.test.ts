import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { userFile } from '#adapters/settings-files';
import { installPath } from '#lib/install-root';
import { DatabaseExecutionStores } from '#adapters/execution-store-database';
import { SystemClock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { CLOSE_ITEM, CLOSE_SEQUENCE, runStatePlaces } from '#processes/spec-flow/values';
import { freshSnapshot } from './run-snapshots.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { sweepRefusal } from './sweep-refusal.ts';
import { xdgFolders } from '#lib/xdg-folders';

const SWEEP = installPath('scripts', 'close-kill-sweep.ts');
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratchHome(): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-sweep-')));
  folders.push(home);
  return home;
}

function withNotesFolder(home: string, folder: string): string {
  mkdirSync(dirname(userFile(xdgFolders({}, home).configuration)), { recursive: true });
  writeFileSync(userFile(xdgFolders({}, home).configuration), `notes:\n  backend: folder\n  folder: ${folder}\n`);
  return home;
}

async function homeWithRow(done: readonly string[]): Promise<string> {
  const home = withNotesFolder(scratchHome(), '~/notes');
  const places = runStatePlaces(xdgFolders({}, home).state);
  mkdirSync(places.folder, { recursive: true });
  const stores = new DatabaseExecutionStores({ url: places.storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
  try {
    await runStoreOf(stores).save({ ...freshSnapshot('ZZ-1', false), sequences: { [CLOSE_SEQUENCE]: { done, facts: {} } } });
  } finally {
    stores.close();
  }
  return home;
}

it('sweep fails on a gap', { timeout: PROCESS_TEST_MS }, async () => {
  const home = await homeWithRow([CLOSE_ITEM.closeTurn, CLOSE_ITEM.cardDone]);

  const env = { ...process.env, SPEC_LOCK_DIR: join(home, 'locks'), TMPDIR: home };
  const answer = spawnSync(process.execPath, [SWEEP, 'ZZ-1', '--home', home, '--repo', home], { encoding: 'utf8', env, timeout: PROCESS_TEST_MS });

  expect(answer.status).toBe(1);
  expect(answer.stdout).toContain(`gap: ${CLOSE_ITEM.specClosed} has no mark before ${CLOSE_ITEM.cardDone}`);
});

it.each<[string, (owner: string) => string, string]>([
  ['the live store under another spelling of its home', (owner) => join(dirname(owner), basename(owner).toUpperCase()), 'holds the live store'],
  ['a home whose notes backend is not folder', () => scratchHome(), 'is obsidian, not folder'],
  ["a notes folder inside the owner's vault", (owner) => withNotesFolder(scratchHome(), join(owner, 'vault', 'inner')), "overlaps the owner's vault"],
])('sweep refuses %s', (_case, sweepHome, refusal) => {
  const owner = withNotesFolder(scratchHome(), '~/vault');
  const home = sweepHome(owner);

  const answer = sweepRefusal({ home, repo: home, env: {} }, { home: owner, env: {} });

  expect(answer).toContain(refusal);
});
