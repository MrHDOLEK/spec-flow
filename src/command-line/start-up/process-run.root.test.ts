import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createClient } from '@libsql/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ProcessEntry } from '#engine/api';
import { type ExecutionStorage, type ExecutionStore, storeIn } from '#engine/storage';
import { SecretRedactor } from '#lib/secret-redaction';
import { runStatePlaces } from '#processes/spec-flow/api';
import { processObjects } from './process-objects.ts';
import { runProcess } from './process-run.root.ts';

type Note = { readonly key: string };

const NOTE_STORAGE: ExecutionStorage<Note> = {
  table: 'note_snapshots',
  codec: { encode: (note) => ({ id: note.key, key: note.key, status: 'success', pid: 1, data: JSON.stringify(note) }), decode: (data) => JSON.parse(data) as Note },
};

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function scratchHome(): string {
  const folder = mkdtempSync(`${tmpdir()}/process-run-`);
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function runPlace(home: string) {
  return { objects: processObjects(), redactor: new SecretRedactor(), env: { HOME: home }, print: () => undefined };
}

async function storedTables(home: string): Promise<readonly unknown[]> {
  const client = createClient({ url: runStatePlaces(home).storeUrl });
  try {
    const { rows } = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table'");
    return rows.map((row) => row.name);
  } finally {
    client.close();
  }
}

describe('runProcess', () => {
  it('runProcess: returns the result of the entry of its table row and closes the stores it opened', async () => {
    const home = scratchHome();
    let kept: ExecutionStore<Note> | undefined;
    const entry: ProcessEntry = async (subject, parts) => {
      kept = storeIn(parts.stores, NOTE_STORAGE);
      await kept.save({ key: subject });
      return { status: 'success' };
    };

    const result = await runProcess('notes', 'lock-free queues', runPlace(home), { notes: async () => entry });
    const closed = kept?.latest('lock-free queues');

    expect(result).toEqual({ status: 'success' });
    await expect(closed).rejects.toThrow();
  });

  it('runProcess: the research row refuses with its message and writes no row', async () => {
    const home = scratchHome();

    const result = await runProcess('research', 'lock-free queues', runPlace(home));

    expect({ result, tables: await storedTables(home) }).toEqual({ result: { status: 'refused', message: 'the research definition is not built yet' }, tables: [] });
  });
});
