import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SERVE_TOKEN_NAME } from '#adapters/run-server-client';
import { configureFilePath } from '#adapters/secret-store';
import { SecretRedactor } from '#lib/secret-redaction';
import type { RunRequest } from '#processes/spec-flow/api';
import { AUTONOMY } from '#processes/spec-flow/values';
import { WORKFLOW_PATH } from '../start-up/index.ts';
import { type CliDeps, EXIT, UsageError } from './cli-command.ts';
import { command as resume } from './resume.ts';
import { command as start } from './start.ts';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';
import { xdgFolders } from '#lib/xdg-folders';

const SERVE_TOKEN = 'dummy-start-token-3b7d20';

const folders: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function startPlace() {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-start-'));
  folders.push(folder);
  mkdirSync(join(folder, 'docs', 'specs'), { recursive: true });
  writeFileSync(join(folder, 'docs', 'specs', 'ZZ-1-print-the-date.md'), '---\nid: ZZ-1\n---\n');
  const store = memoryRunStore();
  const requests: RunRequest[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    store: () => store,
    claims: () => standInClaims(tmpdir()),
    flow: {
      record: async () => {
        throw new Error('not used');
      },
      actorServer: () => {
        throw new Error('not used');
      },
      newSpec: async () => ({ id: '', text: '' }),
      board: async () => '',
      specKnown: async (specId) => specId === 'ZZ-1',
      projectHook: async () => undefined,
      boardInitMissing: async () => ({ lines: [], refusal: undefined }),
    },
    runSpec: async (request) => {
      requests.push(request);
      return { status: 'success' };
    },
    runProcess: async () => {
      throw new Error('not used');
    },
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: async () => EXIT.done,
    installMachine: async () => false,
    env: {},
    cwd: folder,
    print: () => undefined,
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
  return { deps, store, requests, err };
}

type StartBodies = { url: string; bodies: unknown[] };

async function bodyOf(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

async function startRecordingServer(): Promise<StartBodies> {
  const bodies: unknown[] = [];
  let started: () => void = () => {};
  const startSeen = new Promise<void>((resolve) => {
    started = resolve;
  });
  const reply = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = request.url ?? '';
    if (path.startsWith(`${WORKFLOW_PATH}/create-run`)) return void response.end(JSON.stringify({ runId: 'run-1' }));
    if (path.startsWith(`${WORKFLOW_PATH}/start-async`)) {
      bodies.push(await bodyOf(request));
      started();
      return void response.end(JSON.stringify({ status: 'success', result: { status: 'success' } }));
    }
    await startSeen;
    response.end();
  };
  const server = createServer((request, response) => void reply(request, response));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise((closed) => server.close(() => closed())));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, bodies };
}

function servedStartDeps(): CliDeps {
  const home = mkdtempSync(join(tmpdir(), 'spec-run-served-start-'));
  folders.push(home);
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), 'secrets:\n  source: file\n');
  writeFileSync(configureFilePath(xdgFolders({}, home).configuration), `${SERVE_TOKEN_NAME}=${SERVE_TOKEN}\n`, { mode: 0o600 });
  const unused = () => {
    throw new Error('a served start does not use this');
  };
  return {
    store: unused,
    claims: unused,
    flow: { record: unused, actorServer: unused, newSpec: unused, board: unused, specKnown: async (specId) => specId === 'ZZ-1', projectHook: async () => undefined, boardInitMissing: async () => ({ lines: [], refusal: undefined }) },
    runSpec: unused,
    runProcess: unused,
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: unused,
    installMachine: unused,
    env: { HOME: home },
    cwd: home,
    print: () => {},
    warn: () => {},
    redactor: new SecretRedactor(),
  };
}

async function piped<T>(work: () => Promise<T>): Promise<T> {
  const output = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true });
  try {
    return await work();
  } finally {
    if (output) Object.defineProperty(process.stdout, 'isTTY', output);
    else Reflect.deleteProperty(process.stdout, 'isTTY');
  }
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
    await store.save({ ...freshSnapshot('ZZ-404', false), status: 'suspended' });
    expect(await resume.run(['ZZ-404'], deps)).toBe(EXIT.done);
    expect(requests.map((request) => request.specId)).toEqual(['ZZ-1', 'ZZ-404']);
  });

  it('cli: start --server refuses a bad ID before it reaches the server', async () => {
    const { deps, requests } = startPlace();
    await expect(start.run(['zz-1', '--server', 'http://127.0.0.1:9'], deps)).rejects.toThrow('start: bad spec ID: zz-1');
    expect(requests).toEqual([]);
  });

  it('cli: start --server with --autonomy sends the policy name in the start body', async () => {
    const server = await startRecordingServer();

    const code = await piped(() => start.run(['ZZ-1', '--server', server.url, '--autonomy', AUTONOMY.untilArchitect], servedStartDeps()));

    expect({ code, bodies: server.bodies }).toEqual({ code: EXIT.done, bodies: [{ inputData: { specId: 'ZZ-1', kind: 'start', autonomy: AUTONOMY.untilArchitect } }] });
  });

  it('cli: start --server makes the missing board on the client before it reaches the server, and prints each part it makes', async () => {
    const server = await startRecordingServer();
    const served = servedStartDeps();
    const out: string[] = [];
    const deps: CliDeps = { ...served, print: (line) => out.push(line), flow: { ...served.flow, boardInitMissing: async () => ({ lines: ['board scaffolded in vault Manager'], refusal: undefined }) } };

    const code = await piped(() => start.run(['ZZ-1', '--server', server.url], deps));

    expect({ code, first: out[0], bodies: server.bodies.length }).toEqual({ code: EXIT.done, first: 'board scaffolded in vault Manager', bodies: 1 });
  });

  it('cli: start --server sends a spec this checkout does not know to the server with no board step', async () => {
    const server = await startRecordingServer();
    const served = servedStartDeps();
    const deps: CliDeps = {
      ...served,
      flow: {
        ...served.flow,
        boardInitMissing: async () => {
          throw new Error('the board step ran for a spec this checkout does not know');
        },
      },
    };

    const code = await piped(() => start.run(['ZZ-404', '--server', server.url], deps));

    expect({ code, bodies: server.bodies }).toEqual({ code: EXIT.done, bodies: [{ inputData: { specId: 'ZZ-404', kind: 'start' } }] });
  });

  it('cli: start --server refuses in one line when the board step refuses, and sends nothing to the server', async () => {
    const server = await startRecordingServer();
    const served = servedStartDeps();
    const err: string[] = [];
    const deps: CliDeps = { ...served, warn: (line) => err.push(line), flow: { ...served.flow, boardInitMissing: async () => ({ lines: [], refusal: 'vault Manager gave no answer for Boards/Pipeline.md' }) } };

    const code = await piped(() => start.run(['ZZ-1', '--server', server.url], deps));

    expect({ code, err, bodies: server.bodies }).toEqual({ code: EXIT.failed, err: ['ZZ-1: not started: vault Manager gave no answer for Boards/Pipeline.md'], bodies: [] });
  });
});

describe('start archive flags', () => {
  it.each([
    [[], undefined],
    [['--archive'], { archiveChosen: true, archivePlace: 'Knowledge/Spec Kit' }],
    [['--archive-to', 'Knowledge/Kits'], { archiveChosen: true, archivePlace: 'Knowledge/Kits' }],
    [['--archive', '--archive-to', 'Knowledge/Kits'], { archiveChosen: true, archivePlace: 'Knowledge/Kits' }],
    [['--noarchive'], { archiveChosen: false }],
  ])('cli: start %j puts %j into the answers of the run request', async (flags, answers) => {
    const { deps, requests } = startPlace();

    await start.run(['ZZ-1', ...flags], deps);

    expect(requests.map((request) => request.answers)).toEqual([answers]);
  });

  it.each([
    [['--noarchive', '--archive'], '--noarchive excludes --archive and --archive-to'],
    [['--noarchive', '--archive-to', 'Knowledge/Kits'], '--noarchive excludes --archive and --archive-to'],
    [['--archive-to', '/etc/kits'], 'the archive place /etc/kits is absolute: name a folder from the top of the notes'],
    [['--archive-to', 'Knowledge/../../kits'], 'the archive place Knowledge/../../kits holds a .. segment: name a folder inside the notes'],
  ])('cli: start %j is refused before the run starts', async (flags, refusal) => {
    const { deps, requests } = startPlace();

    const started = start.run(['ZZ-1', ...flags], deps);

    await expect(started).rejects.toThrow(new UsageError(refusal));
    expect(requests).toEqual([]);
  });
});
