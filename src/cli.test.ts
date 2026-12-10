import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT, main, type CliDeps, type Screens } from './cli.ts';
import { markdownTable } from '#lib/markdown-sections';
import type { BoardAction, NewSpecOptions } from '#processes/spec-flow/api';
import { fakeFlowRecord } from './run-continuity/flow-record.fixture.ts';
import type { EngineResult } from '#engine/api';
import type { RunRequest } from '#processes/spec-flow/api';
import { PROCESS_TEST_MS } from './process-test-timeout.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import { freshSnapshot } from './run-continuity/run-snapshots.fixture.ts';
import { standInClaims } from './run-continuity/run-claims.fixture.ts';

const folders: string[] = [];
const WIDER_THAN_ANY_PATH: Screens = { out: { width: 400, colour: false }, err: { width: 400, colour: false } };

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function scratch(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-cli-'));
  folders.push(folder);
  return folder;
}

function folderWithSpec(id: string): string {
  const folder = scratch();
  mkdirSync(join(folder, 'docs', 'specs'), { recursive: true });
  writeFileSync(join(folder, 'docs', 'specs', `${id}-print-the-date.md`), `---\nid: ${id}\n---\n`);
  return folder;
}

function panelText(lines: string[]): string {
  return lines
    .join('\n')
    .split('\n')
    .filter((line) => line.startsWith('│'))
    .map((line) => line.slice(1, -1).trim())
    .join(' ');
}

function cli(result: EngineResult = { status: 'success' }) {
  const out: string[] = [];
  const err: string[] = [];
  const requests: RunRequest[] = [];
  const created: NewSpecOptions[] = [];
  const boards: BoardAction[] = [];
  const sessions: string[] = [];
  const store = memoryRunStore();
  const record = fakeFlowRecord('ZZ-1');
  const deps: CliDeps = {
    store: () => store,
    claims: () => standInClaims(tmpdir()),
    flow: {
      record: async () => record,
      actorServer: () => {
        throw new Error('not used');
      },
      newSpec: async (options) => {
        created.push(options);
        return { id: 'ZZ-4', text: 'ZZ-4 opened' };
      },
      board: async (action) => {
        boards.push(action);
        return `board ${action}`;
      },
      specKnown: async (specId) => specId === 'ZZ-1',
      projectHook: async () => undefined,
      boardInitMissing: async () => ({ lines: [], refusal: undefined }),
    },
    runSpec: async (request) => {
      requests.push(request);
      return result;
    },
    runProcess: async () => {
      throw new Error('not used');
    },
    ownerTerminal: async () => {
      throw new Error('no owner terminal here');
    },
    serveSession: async () => {
      sessions.push('served');
      return EXIT.done;
    },
    installMachine: async () => false,
    env: {},
    cwd: folderWithSpec('ZZ-1'),
    print: (line) => out.push(line),
    warn: (line) => err.push(line),
    redactor: new SecretRedactor(),
  };
  return { deps, out, err, requests, created, boards, sessions, store, record };
}

describe('cli', { timeout: PROCESS_TEST_MS }, () => {

  it('cli: align pads the tables of each file it names', async () => {
    const { deps, out } = cli();
    const folder = scratch();
    writeFileSync(join(folder, 'a.md'), '| # | Result |\n|---|---|\n| G1 | ✅ ran |\n');
    writeFileSync(join(folder, 'b.md'), '# B\n');
    expect(await main(['align', join(folder, 'a.md'), join(folder, 'b.md')], deps)).toBe(EXIT.done);
    expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe(`${markdownTable(['#', 'Result'], [['G1', '✅ ran']])}\n`);
    expect(out).toEqual([`${join(folder, 'a.md')}: aligned 1 table`, `${join(folder, 'b.md')}: aligned 0 tables`]);
    expect(await main(['align'], deps)).toBe(EXIT.usage);
  });

  it('cli: new --work refuses a literal backslash before n or t, as the session\'s spec_new does', async () => {
    const { deps, created, err } = cli();
    const work = join(scratch(), 'work.md');
    writeFileSync(work, 'print it with printf a\\nb\n');
    expect(await main(['new', 'Print', 'the', 'date', '--work', work], deps)).toBe(EXIT.failed);
    expect(created).toEqual([]);
    expect(err).toEqual(['refused: a literal backslash before n or t, because the vault turns that pair into a line break or a tab']);
  });

  it('cli: new --work and --brief refuse a line that is exactly ## <name>, as the session\'s spec_new does', async () => {
    const { deps, created, err } = cli();
    const folder = scratch();
    writeFileSync(join(folder, 'design.md'), 'The design.\n\n## Approach\n\nbuild it\n');
    for (const option of ['--work', '--brief']) {
      expect(await main(['new', 'Print', 'the', 'date', option, join(folder, 'design.md')], deps)).toBe(EXIT.failed);
    }
    expect(created).toEqual([]);
    expect(err).toEqual([
      'refused: a line that is exactly ## <name> inside a body, because it ends the section',
      'refused: a line that is exactly ## <name> inside a body, because it ends the section',
    ]);
  });

  it('cli: status --history with no ID exits 2 with the usage line only', async () => {
    const { deps, out, err, store } = cli();
    await store.save(freshSnapshot('ZZ-1', false));
    expect(await main(['status', '--history'], deps)).toBe(EXIT.usage);
    expect(out).toEqual([]);
    expect(panelText(err)).toBe('status --history takes one spec ID');
  });

  it('cli: start passes --auto and --noauto, and start alone keeps the spec’s auto', async () => {
    const { deps, requests } = cli();
    expect(await main(['start', 'ZZ-1', '--auto'], deps)).toBe(EXIT.done);
    expect(await main(['start', 'ZZ-1', '--noauto'], deps)).toBe(EXIT.done);
    expect(await main(['start', 'ZZ-1'], deps)).toBe(EXIT.done);
    expect(requests.map((request) => [request.kind, request.auto])).toEqual([
      ['start', true],
      ['start', false],
      ['start', undefined],
    ]);
  });

  it('cli: --auto with --noauto is a usage error and starts nothing', async () => {
    const { deps, requests, err } = cli();
    expect(await main(['start', 'ZZ-1', '--auto', '--noauto'], deps)).toBe(EXIT.usage);
    expect(requests).toEqual([]);
    expect(panelText(err)).toBe('--auto and --noauto exclude each other');
  });

  it('cli: start passes --autonomy by name, and --autonomy with --auto is a usage error', async () => {
    const { deps, requests, err } = cli();

    const named = await main(['start', 'ZZ-1', '--autonomy', 'auto-until-architect'], deps);
    const both = await main(['start', 'ZZ-1', '--autonomy', 'auto-until-architect', '--auto'], deps);

    expect([named, both]).toEqual([EXIT.done, EXIT.usage]);
    expect(requests.map((request) => request.autonomy)).toEqual(['auto-until-architect']);
    expect(panelText(err)).toBe('--autonomy excludes --auto and --noauto');
  });

  it('cli: resume passes --accept-lines', async () => {
    const { deps, requests } = cli();
    await main(['resume', 'ZZ-1', '--accept-lines'], deps);
    await main(['resume', 'ZZ-1'], deps);
    expect(requests).toEqual([
      { specId: 'ZZ-1', kind: 'resume', auto: undefined, acceptLines: true },
      { specId: 'ZZ-1', kind: 'resume', auto: undefined, acceptLines: false },
    ]);
  });

  it('cli: a refused start prints the message and exits nonzero', async () => {
    const { deps, err } = cli({ status: 'refused', message: 'a run for ZZ-1 exists' });
    expect(await main(['start', 'ZZ-1'], deps)).toBe(EXIT.failed);
    expect(err).toEqual(['a run for ZZ-1 exists']);
  });

  it('cli: a suspended run names the stop and the resume, and exits nonzero', async () => {
    const { deps, err } = cli({ status: 'suspended', stop: 'clarify', detail: 'Q1, Q2' });
    expect(await main(['resume', 'ZZ-1'], deps)).toBe(EXIT.suspended);
    expect(err).toEqual(['ZZ-1: suspended at clarify: Q1, Q2', "Run spec-run resume ZZ-1 when the owner's part is done."]);
  });

  it('cli: status lists each spec’s latest run, and a dead running run reads interrupted', async () => {
    const { deps, out, store } = cli();
    const one = { ...freshSnapshot('ZZ-1', false), status: 'suspended' as const, actor: 'analyst', step: 'work', stop: 'clarify' as const, stopDetail: 'Q1', openQuestions: ['Q1'] };
    const two = { ...freshSnapshot('ZZ-2', false), actor: 'developer', step: 'slice', pid: 999_999_999 };
    await store.save(one);
    await store.save(two);
    expect(await main(['status'], deps)).toBe(EXIT.done);
    expect(out).toEqual([
      `ZZ-1 suspended, actor analyst, step work, stop clarify: Q1, open questions Q1 (run ${one.runId}, pid ${one.pid})`,
      `ZZ-2 interrupted, actor developer, step slice (run ${two.runId}, pid 999999999)`,
    ]);
  });

  it('cli: status --history prints each note’s log and the spec’s log', async () => {
    const { deps, out, record } = cli();
    await record.openNote('analyst', 'hard', 'Analyst');
    await record.noteLog('analyst', 'work started');
    await record.bump('analyst', 'doing', 'analyst started');
    expect(await main(['status', 'ZZ-1', '--history'], deps)).toBe(EXIT.done);
    expect(out[0]).toBe('ZZ-1: no run');
    expect(out.slice(1).map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''))).toEqual([
      '## analyst',
      'opened',
      'work started',
      '## spec',
      'analyst started',
    ]);
  });

  it('cli: new and board reach the flow commands with their options', async () => {
    const { deps, created, boards, out, err } = cli();
    const folder = scratch();
    writeFileSync(join(folder, 'brief.md'), 'why\n');
    expect(await main(['new', 'A', 'title', '--brief', join(folder, 'brief.md'), '--worktree', '--auto', '--no-start'], deps)).toBe(EXIT.done);
    expect(await main(['new', 'ZZ-7', 'Print', 'the', 'date', '--work', join(folder, 'brief.md'), '--no-start'], deps)).toBe(EXIT.done);
    expect(await main(['new', 'B', '--brief', join(folder, 'missing.md')], deps, WIDER_THAN_ANY_PATH)).toBe(EXIT.usage);
    expect(await main(['board', 'sync'], deps)).toBe(EXIT.done);
    expect(await main(['board', 'move'], deps)).toBe(EXIT.usage);
    expect(created).toEqual([
      { title: 'A title', id: undefined, brief: 'why\n', work: undefined, worktree: true, auto: true },
      { title: 'Print the date', id: 'ZZ-7', brief: undefined, work: 'why\n', worktree: false, auto: false },
    ]);
    expect(panelText(err.slice(0, 1))).toBe(`--brief names a file, and ${join(folder, 'missing.md')} is none`);
    expect(boards).toEqual(['sync']);
    expect(out).toEqual(['ZZ-4 opened', 'ZZ-4 opened', 'board sync']);
  });

  it('cli: mcp serves the session and takes no arguments', async () => {
    const { deps, sessions } = cli();
    expect(await main(['mcp'], deps)).toBe(EXIT.done);
    expect(await main(['mcp', 'ZZ-1'], deps)).toBe(EXIT.usage);
    expect(sessions).toEqual(['served']);
  });

  it('cli: an unknown command or option prints an error panel and the help to try', async () => {
    const { deps, err } = cli();
    expect(await main(['stop', 'ZZ-1'], deps)).toBe(EXIT.usage);
    expect(await main(['start', 'ZZ-1', '--bypass'], deps)).toBe(EXIT.usage);
    expect(err.map((page) => page.split('\n').at(-1))).toEqual([" Try 'spec-run --help'", " Try 'spec-run start --help'"]);
    expect(panelText(err)).toBe('unknown command stop unknown option --bypass');
  });
});
