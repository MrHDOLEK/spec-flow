import { describe, expect, it } from 'vitest';
import { lockPathOf, observabilityFileBeside, statePlaces } from './index.ts';

const STATE_ROOT = '/Users/someone/.local/state';
const NAMES = { folder: 'tool-state', store: 'tool.db' };
const FOLDER = '/Users/someone/.local/state/tool-state';

describe('state places', () => {
  it('puts the folder, the store and the observability file under the state root', () => {
    const places = statePlaces(STATE_ROOT, NAMES);

    expect(places).toEqual({
      folder: FOLDER,
      store: `${FOLDER}/tool.db`,
      storeUrl: `file:${FOLDER}/tool.db`,
      observability: `${FOLDER}/observability.duckdb`,
    });
  });

  it('puts the lock of a key in the locks folder', () => {
    const path = lockPathOf(FOLDER, 'A-1');

    expect(path).toBe(`${FOLDER}/locks/A-1.lock`);
  });

  it.each([
    { url: `file:${FOLDER}/tool.db`, expected: `${FOLDER}/observability.duckdb` },
    { url: 'libsql://remote.example', expected: undefined },
  ])('finds the observability file beside the store $url', ({ url, expected }) => {
    const file = observabilityFileBeside(url);

    expect(file).toBe(expected);
  });
});
