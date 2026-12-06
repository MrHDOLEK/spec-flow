import { chmodSync, existsSync, mkdirSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DuckDBStore } from '@mastra/duckdb';
import { LibSQLStore } from '@mastra/libsql';
import { describe, expect, it } from 'vitest';
import { observabilityPath, prepareStateFolder, stateFolder, storePath, storeUrl } from './store-path.ts';

describe('store', () => {
  it('store: the store is ~/.local/state/spec-run/spec-run.db', () => {
    expect(stateFolder('/Users/someone')).toBe('/Users/someone/.local/state/spec-run');
    expect(storePath('/Users/someone')).toBe('/Users/someone/.local/state/spec-run/spec-run.db');
    expect(storeUrl('/Users/someone')).toBe('file:/Users/someone/.local/state/spec-run/spec-run.db');
  });

  it('store: only the owner may open the state folder, also one made 755 before', () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-store-'));
    expect(statSync(prepareStateFolder(home)).mode & 0o777).toBe(0o700);
    const older = mkdtempSync(join(tmpdir(), 'spec-run-store-'));
    mkdirSync(stateFolder(older), { recursive: true });
    chmodSync(stateFolder(older), 0o755);
    expect(statSync(prepareStateFolder(older)).mode & 0o777).toBe(0o700);
  });

  it('store: libSQL opens the store under a scratch home', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-store-'));
    prepareStateFolder(home);
    const store = new LibSQLStore({ id: 'spec-run', url: storeUrl(home) });
    await store.init();
    expect(existsSync(storePath(home))).toBe(true);
  });

  it('store: duckdb opens the observability store under a scratch home', async () => {
    const home = mkdtempSync(join(tmpdir(), 'spec-run-store-'));
    prepareStateFolder(home);
    expect(observabilityPath(home)).toBe(join(stateFolder(home), 'observability.duckdb'));
    const store = new DuckDBStore({ id: 'spec-run-observability', path: observabilityPath(home) });
    await store.init();
    expect(existsSync(observabilityPath(home))).toBe(true);
    await store.close();
  });
});
