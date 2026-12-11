import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { LiveExecutions } from '#engine/api';
import { errorText } from '#lib/error-text';
import { SecretRedactor } from '#lib/secret-redaction';
import { leftoverChildren, type RecordedChild, stopLeftovers } from '#machine-upkeep/leftover-processes';
import { runStoreOf } from '#processes/spec-flow/dsl';
import { liveExecutions } from './live-executions.ts';
import { runStateOf } from './run-state.ts';
import { type ClaimObjects, runClaims } from './run-claims.ts';

type StorePlaces = ReturnType<typeof runStateOf>;
type StoreFiles = ReadonlyMap<string, Buffer>;
type StoreFileReader = (path: string) => Buffer | undefined;

const COPIED_ENDINGS = ['', '-wal', '-journal'];
const COPY_TRIES = 5;
const STEADY_PAUSE_MS = 20;
const MISSING_FILE = 'ENOENT';
const FILE_URL_PREFIX = 'file:';

export type LeftoverPlace = {
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly check: boolean;
  readonly objects: ClaimObjects;
  readonly print: (line: string) => void;
  readonly readStoreFile?: StoreFileReader;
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

function fileBytes(path: string): Buffer | undefined {
  try {
    return readFileSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === MISSING_FILE) return undefined;
    throw error;
  }
}

function storeFiles(store: string, readFile: StoreFileReader): StoreFiles {
  const files = new Map<string, Buffer>();
  for (const ending of COPIED_ENDINGS) {
    const bytes = readFile(`${store}${ending}`);
    if (bytes !== undefined) files.set(ending, bytes);
  }
  return files;
}

function sameFiles(first: StoreFiles, second: StoreFiles): boolean {
  return first.size === second.size && [...first].every(([ending, bytes]) => second.get(ending)?.equals(bytes) === true);
}

async function steadyStoreFiles(store: string, readFile: StoreFileReader, clock: ClaimObjects['clock']): Promise<StoreFiles> {
  for (let attempt = 0; attempt < COPY_TRIES; attempt += 1) {
    if (attempt > 0) await clock.after(STEADY_PAUSE_MS);
    const first = storeFiles(store, readFile);
    if (sameFiles(first, storeFiles(store, readFile))) return first;
  }
  throw new Error(`the store changed during each of ${COPY_TRIES} reads: ${store}`);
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

async function liveKeysInCopy(places: StorePlaces, objects: ClaimObjects, readFile: StoreFileReader): Promise<readonly string[]> {
  const copyFolder = mkdtempSync(join(tmpdir(), 'spec-run-store-copy-'));
  try {
    const copy = join(copyFolder, basename(places.store));
    for (const [ending, bytes] of await steadyStoreFiles(places.store, readFile, objects.clock)) writeFileSync(`${copy}${ending}`, bytes);
    return await liveKeysIn(`${FILE_URL_PREFIX}${copy}`, places, objects);
  } finally {
    rmSync(copyFolder, { recursive: true, force: true });
  }
}

function storedLiveKeys(places: StorePlaces, objects: ClaimObjects, readFile: StoreFileReader): LiveExecutions {
  return {
    keys: async () => {
      if (!existsSync(places.store)) return [];
      return liveKeysInCopy(places, objects, readFile);
    },
  };
}

export async function leftoverProcesses(place: LeftoverPlace): Promise<boolean> {
  const { RecordedSshAgents } = await import('#adapters/key-agent');
  const places = runStateOf(place.env, place.home);
  const children = new RecordedSshAgents({ stateFolder: places.folder });
  let found: RecordedChild[];
  try {
    found = await leftoverChildren(children, storedLiveKeys(places, place.objects, place.readStoreFile ?? fileBytes));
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
