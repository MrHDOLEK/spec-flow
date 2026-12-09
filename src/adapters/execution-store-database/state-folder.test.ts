import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDBStore } from '@mastra/duckdb';
import { LibSQLStore } from '@mastra/libsql';
import { describe, expect, it, onTestFinished } from 'vitest';
import { statePlaces } from '../../core/process-engine/values/index.ts';
import { preparedStateFolder } from './index.ts';

const NAMES = { folder: 'tool-state', store: 'tool.db' };
const OWNER_ONLY = 0o700;
const OPEN_TO_ALL = 0o755;

function scratchHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'state-folder-'));
  onTestFinished(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

describe('state folder', () => {
  it('store: only the owner may open the state folder', () => {
    const { folder } = statePlaces(scratchHome(), NAMES);

    const prepared = preparedStateFolder(folder);

    expect(statSync(prepared).mode & 0o777).toBe(OWNER_ONLY);
  });

  it('store: only the owner may open a state folder made 755 before', () => {
    const { folder } = statePlaces(scratchHome(), NAMES);
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, OPEN_TO_ALL);

    const prepared = preparedStateFolder(folder);

    expect(statSync(prepared).mode & 0o777).toBe(OWNER_ONLY);
  });

  it('store: libSQL opens the store under a scratch home', async () => {
    const places = statePlaces(scratchHome(), NAMES);
    preparedStateFolder(places.folder);

    await new LibSQLStore({ id: 'state-folder', url: places.storeUrl }).init();

    expect(existsSync(places.store)).toBe(true);
  });

  it('store: duckdb opens the observability store under a scratch home', async () => {
    const places = statePlaces(scratchHome(), NAMES);
    preparedStateFolder(places.folder);
    const store = new DuckDBStore({ id: 'state-folder-observability', path: places.observability });

    await store.init();
    await store.close();

    expect(existsSync(places.observability)).toBe(true);
  });
});
