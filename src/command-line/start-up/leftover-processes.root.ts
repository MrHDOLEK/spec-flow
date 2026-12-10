import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { LiveExecutions } from '#engine/api';
import { errorText } from '#lib/error-text';
import { SecretRedactor } from '#lib/secret-redaction';
import { leftoverChildren, type RecordedChild, stopLeftovers } from '#machine-upkeep/leftover-processes';
import { runStatePlaces } from '#processes/spec-flow/api';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { liveExecutions } from './live-executions.ts';
import { type ClaimObjects, runClaims } from './run-claims.ts';

type StorePlaces = ReturnType<typeof runStatePlaces>;

const SIDE_FILE_ENDINGS = ['-wal', '-shm', '-journal'];
const FILE_URL_PREFIX = 'file:';

export type LeftoverPlace = {
  readonly home: string;
  readonly check: boolean;
  readonly objects: ClaimObjects;
  readonly print: (line: string) => void;
};

function leftoverLine(child: RecordedChild): string {
  return `leftover process: ${child.pid} (${child.command}), run ${child.owner.pid}, key ${child.key ?? 'none'}`;
}

function stoppedLine(child: RecordedChild): string {
  return `leftover process stopped: ${child.pid} (${child.command})`;
}

function notStoppedLine(child: RecordedChild): string {
  return `leftover process not stopped: ${child.pid} (${child.command})`;
}

function hasSideFiles(store: string): boolean {
  return SIDE_FILE_ENDINGS.some((ending) => existsSync(`${store}${ending}`));
}

async function liveKeysIn(storeUrl: string, places: StorePlaces, objects: ClaimObjects): Promise<readonly string[]> {
  const { DatabaseExecutionStores } = await import('#adapters/execution-store-database');
  const stores = new DatabaseExecutionStores({ url: storeUrl, redactor: new SecretRedactor(), clock: objects.clock });
  try {
    return await liveExecutions(runStoreOf(stores), runClaims(objects, places.folder)).keys();
  } finally {
    stores.close();
  }
}

async function liveKeysInCopy(places: StorePlaces, objects: ClaimObjects): Promise<readonly string[]> {
  const copyFolder = mkdtempSync(join(tmpdir(), 'spec-run-store-copy-'));
  try {
    const copy = join(copyFolder, basename(places.store));
    copyFileSync(places.store, copy);
    return await liveKeysIn(`${FILE_URL_PREFIX}${copy}`, places, objects);
  } finally {
    rmSync(copyFolder, { recursive: true, force: true });
  }
}

function storedLiveKeys(places: StorePlaces, objects: ClaimObjects): LiveExecutions {
  return {
    keys: async () => {
      if (!existsSync(places.store)) return [];
      if (hasSideFiles(places.store)) return liveKeysIn(places.storeUrl, places, objects);
      return liveKeysInCopy(places, objects);
    },
  };
}

export async function leftoverProcesses(place: LeftoverPlace): Promise<boolean> {
  const { RecordedSshAgents } = await import('#adapters/key-agent');
  const places = runStatePlaces(place.home);
  const children = new RecordedSshAgents({ stateFolder: places.folder });
  let found: RecordedChild[];
  try {
    found = await leftoverChildren(children, storedLiveKeys(places, place.objects));
  } catch (error) {
    place.print(`leftover check skipped: ${errorText(error)}`);
    return true;
  }
  if (place.check) {
    for (const child of found) place.print(leftoverLine(child));
    return found.length === 0;
  }
  const { stopped, left } = await stopLeftovers(children, found);
  for (const child of stopped) place.print(stoppedLine(child));
  for (const child of left) place.print(notStoppedLine(child));
  return left.length === 0;
}
