import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { SecretRedactor } from '#lib/secret-redaction';
import type { NewSpecOptions, RunRequest } from '#processes/spec-flow/api';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { standInClaims } from '../../run-continuity/run-claims.fixture.ts';
import { type CliDeps, EXIT } from './cli-command.ts';
import { command as newCommand } from './new.ts';

const OPENED_ID = 'ZZ-4';
const OPENED_TEXT = 'ZZ-4 opened on the branch ZZ-4';

function newPlace() {
  const created: NewSpecOptions[] = [];
  const requests: RunRequest[] = [];
  const out: string[] = [];
  const unused = () => {
    throw new Error('new does not use this');
  };
  const store = memoryRunStore();
  const deps: CliDeps = {
    store: () => store,
    claims: () => standInClaims(tmpdir()),
    flow: {
      record: unused,
      actorServer: unused,
      newSpec: async (options) => {
        created.push(options);
        return { id: OPENED_ID, text: OPENED_TEXT };
      },
      board: unused,
      specKnown: async (specId) => specId === OPENED_ID,
      projectHook: async () => undefined,
      boardInitMissing: async () => ({ lines: [], refusal: undefined }),
    },
    runSpec: async (request) => {
      requests.push(request);
      return { status: 'success' };
    },
    runProcess: unused,
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: unused,
    installMachine: unused,
    env: {},
    cwd: tmpdir(),
    print: (line) => out.push(line),
    warn: (line) => out.push(line),
    redactor: new SecretRedactor(),
  };
  return { deps, created, requests, out };
}

describe('new', () => {
  it('new starts the run of the spec it opened', async () => {
    const { deps, created, requests, out } = newPlace();

    const code = await newCommand.run(['export', 'the', 'report', 'to', 'PDF'], deps);

    expect({ code, created: created.map((options) => options.title), first: out[0], requests }).toEqual({
      code: EXIT.done,
      created: ['export the report to PDF'],
      first: OPENED_TEXT,
      requests: [{ specId: OPENED_ID, kind: 'start', acceptLines: false }],
    });
  });

  it('new --no-start only opens the spec', async () => {
    const { deps, created, requests, out } = newPlace();

    const code = await newCommand.run(['--no-start', 'export', 'the', 'report', 'to', 'PDF'], deps);

    expect({ code, created: created.map((options) => options.title), out, requests }).toEqual({
      code: EXIT.done,
      created: ['export the report to PDF'],
      out: [OPENED_TEXT],
      requests: [],
    });
  });
});
