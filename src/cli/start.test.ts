import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunRequest } from '../mastra/workflows/run-session.ts';
import { MemoryRunStore, newSnapshot } from '../mastra/workflows/run-store.ts';
import { type CliDeps, EXIT } from './cli-command.ts';
import { command as resume } from './resume.ts';
import { command as start } from './start.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function startPlace() {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-start-'));
  folders.push(folder);
  mkdirSync(join(folder, 'docs', 'specs'), { recursive: true });
  writeFileSync(join(folder, 'docs', 'specs', 'ZZ-1-print-the-date.md'), '---\nid: ZZ-1\n---\n');
  const store = new MemoryRunStore();
  const requests: RunRequest[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    store: () => store,
    flow: {
      record: async () => {
        throw new Error('not used');
      },
      actorServer: () => {
        throw new Error('not used');
      },
      newSpec: async () => '',
      board: async () => '',
    },
    runSpec: async (request) => {
      requests.push(request);
      return { status: 'success' };
    },
    serveSession: async () => EXIT.done,
    env: {},
    cwd: folder,
    print: () => undefined,
    warn: (line) => err.push(line),
  };
  return { deps, store, requests, err };
}

describe('start and resume', () => {
  it('cli: a bad ID is refused with no stack trace', async () => {
    const { deps, requests, err, store } = startPlace();
    expect(await start.run(['zz-1'], deps)).toBe(EXIT.failed);
    expect(await resume.run(['ZZ-1-print'], deps)).toBe(EXIT.failed);
    expect(await start.run(['ZZ-404'], deps)).toBe(EXIT.failed);
    expect(await resume.run(['ZZ-404'], deps)).toBe(EXIT.failed);
    expect(requests).toEqual([]);
    expect(err).toEqual([
      'zz-1: no spec with this ID',
      'ZZ-1-print: no spec with this ID',
      'ZZ-404: no spec with this ID',
      'ZZ-404: no spec with this ID',
    ]);
    expect(await start.run(['ZZ-1'], deps)).toBe(EXIT.done);
    await store.put({ ...newSnapshot('ZZ-404', false), status: 'suspended' });
    expect(await resume.run(['ZZ-404'], deps)).toBe(EXIT.done);
    expect(requests.map((request) => request.specId)).toEqual(['ZZ-1', 'ZZ-404']);
  });

  it('cli: start --server refuses a bad ID before it reaches the server', async () => {
    const { deps, requests } = startPlace();
    await expect(start.run(['zz-1', '--server', 'http://127.0.0.1:9'], deps)).rejects.toThrow('start: bad spec ID: zz-1');
    expect(requests).toEqual([]);
  });
});
