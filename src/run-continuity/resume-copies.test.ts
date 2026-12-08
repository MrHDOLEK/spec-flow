import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { ActorOutcome } from '../actor-launch/actor-launch.ts';
import { EXIT } from '../cli.ts';
import { ACTORS, logLines } from '../flow-record/note-format.ts';
import { notePath } from '../flow-record/notes.ts';
import { processWiring } from '../mastra/run-wiring.ts';
import { ScriptedTerminal } from '../mastra/workflows/actor-script.fixture.ts';
import { SPEC_LOG } from '../mastra/workflows/flow-record-port.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { cleanScenes, scene } from '../mastra/workflows/join-scene.fixture.ts';
import { quietGit, SCENE_HOOK, type VaultScene } from '../mastra/workflows/vault-scene.fixture.ts';
import {
  NOTES_FOLDER_MARK,
  namesIn,
  REDACTED_TEXT,
  type RowCopy,
  redactedRow,
  VAULT_NAME_MARK,
  WORKTREE_MARK,
} from './open-row-copies/row-redaction.ts';

const COPIES_FOLDER = join(import.meta.dirname, 'open-row-copies');
const NAMES_FILE = join(homedir(), '.config', 'spec-run', 'sf1-redaction-names.txt');
const STAND_IN_STOPS = 'the stand-in stops after the step the test names';
const CHECKED_LINE = '- 2026-12-04 23:00 — a line the run checked';
const WRITTEN_LINE = '- 2026-12-04 23:45 — a line the run wrote';
const WRITTEN_LINE_KEY = 'line';
const LOCAL_PATH_ROOTS = ['/Users/', '/home/', '/private/', '/var/folders/'];

type ResumePoint = { specId: string; reached: string; writtenIn: string[] };

const SETTLED_POINTS: ResumePoint[] = [
  { specId: 'AG-9', reached: 'analyst:settle', writtenIn: ['analyst', 'analyst'] },
  { specId: 'AG-11', reached: 'analyst:settle', writtenIn: [] },
];

const OLD_ROW_POINT: ResumePoint = { specId: 'ZZ-1', reached: 'developer:resume', writtenIn: ['developer', 'developer', SPEC_LOG] };

function copyFiles(): string[] {
  return readdirSync(COPIES_FOLDER).filter((name) => name.endsWith('.json'));
}

function copyOf(specId: string): RowCopy {
  return JSON.parse(readFileSync(join(COPIES_FOLDER, `${specId}.json`), 'utf8')) as RowCopy;
}

function endedPid(): number {
  const ended = spawnSync('true');
  if (ended.pid === undefined) throw new Error('could not start a process to end');
  return ended.pid;
}

function placedCopy(copy: RowCopy, places: Record<string, string>, pid: number): RowCopy {
  const placed = JSON.parse(JSON.stringify(copy), (key, value: unknown) => {
    if (typeof value !== 'string') return value;
    return key === WRITTEN_LINE_KEY ? WRITTEN_LINE : (places[value] ?? value);
  }) as RowCopy;
  return { ...placed, pid, data: { ...placed.data, pid } };
}

async function storeCopy(s: VaultScene, copy: RowCopy): Promise<void> {
  const wiring = processWiring({ redactor: new SecretRedactor(), parts: s.parts(), home: s.home, env: s.env, cwd: s.repo, terminal: new ScriptedTerminal() });
  const places = { [NOTES_FOLDER_MARK]: wiring.notesFolder, [VAULT_NAME_MARK]: wiring.vaultName, [WORKTREE_MARK]: join(s.root, 'worktree') };
  await wiring.store.bySpec();
  wiring.store.close();
  const row = placedCopy(copy, places, endedPid());
  const client = createClient({ url: wiring.storeUrl });
  try {
    await client.execute({
      sql: 'INSERT INTO spec_run_snapshots (run_id, spec_id, status, pid, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: [row.run_id, row.spec_id, row.status, row.pid, JSON.stringify(row.data), row.updated_at],
    });
  } finally {
    client.close();
  }
}

function appendLog(path: string, lines: string[]): void {
  writeFileSync(path, `${readFileSync(path, 'utf8').trimEnd()}\n${[...lines, ''].join('\n')}`);
}

async function standInSpec(s: VaultScene, copy: RowCopy, writtenIn: string[]): Promise<void> {
  const prefix = copy.spec_id.replace(/-\d+$/, '');
  writeFileSync(join(s.repo, 'docs', 'specs', 'README.md'), SCENE_HOOK.replace('- **ID prefix:** ZZ', `- **ID prefix:** ${prefix}`));
  quietGit(s.repo, ['commit', '-q', '--allow-empty', '-am', 'stand-in hook']);
  expect((await s.cli(['board', 'init'])).code).toBe(EXIT.done);
  expect((await s.cli(['new', copy.spec_id, 'Stand', 'in'])).code).toBe(EXIT.done);
  const actor = String(copy.data.actor);
  const record = await s.parts().record(copy.spec_id);
  await record.openNote(actor, 'hard', 'Stand in');
  await record.noteLog(actor, 'work written');
  const counts = copy.data.checkedCounts as Record<string, number>;
  const specPath = (await record.spec()).specPath;
  const ticketFolder = `Tickets/${basename(specPath, '.md')}`;
  for (const note of ACTORS.filter((name) => (counts[name] ?? 0) > 0 || writtenIn.includes(name))) await record.openNote(note, 'hard', 'Stand in');
  const paths: Record<string, string> = { [SPEC_LOG]: specPath };
  for (const note of ACTORS) paths[note] = join(s.vault, notePath(ticketFolder, note));
  for (const [note, path] of Object.entries(paths)) {
    if (!existsSync(path)) continue;
    const held = logLines(readFileSync(path, 'utf8')).length;
    const checked = Array.from({ length: (counts[note] ?? 0) - held }, () => CHECKED_LINE);
    const written = writtenIn.filter((name) => name === note).map(() => WRITTEN_LINE);
    appendLog(path, [...checked, ...written]);
  }
}

function launchedSteps(s: VaultScene): string[] {
  return s.launches.map((step) => `${step.owner}:${step.step} ${step.resumeSession}`);
}

function ownerSession(copy: RowCopy): string | undefined {
  return (copy.data.sessions as Record<string, { sessionId: string }>)[copy.data.actor as string]?.sessionId;
}

async function storedOwnerCopy(point: ResumePoint): Promise<{ s: VaultScene; copy: RowCopy }> {
  const s = scene();
  s.script = async (): Promise<ActorOutcome> => ({ kind: 'failed', sessionId: '', reason: STAND_IN_STOPS });
  const copy = copyOf(point.specId);
  await standInSpec(s, copy, point.writtenIn);
  await storeCopy(s, copy);
  return { s, copy };
}

afterEach(cleanScenes);

describe('resumes the owner copies', { timeout: PROCESS_TEST_MS }, () => {
  it.each(SETTLED_POINTS)('$specId reaches $reached past its checked and written lines', async (point) => {
    const { s, copy } = await storedOwnerCopy(point);

    const resumed = await s.cli(['resume', point.specId], { terminal: new ScriptedTerminal() });

    expect(resumed.err.join('\n')).toContain(STAND_IN_STOPS);
    expect(launchedSteps(s)).toEqual([`${point.reached} ${ownerSession(copy)}`]);
  });

  it(`${OLD_ROW_POINT.specId} stops at foreign-line on its old written lines, and reaches ${OLD_ROW_POINT.reached} once the owner accepts them`, async () => {
    const { s, copy } = await storedOwnerCopy(OLD_ROW_POINT);

    const stopped = await s.cli(['resume', OLD_ROW_POINT.specId], { terminal: new ScriptedTerminal() });
    const stoppedLaunches = launchedSteps(s);
    const accepted = await s.cli(['resume', OLD_ROW_POINT.specId, '--accept-lines'], { terminal: new ScriptedTerminal() });

    expect(stopped.err.join('\n')).toContain(`foreign-line: ${OLD_ROW_POINT.writtenIn.length} line(s)`);
    expect(stoppedLaunches).toEqual([]);
    expect(accepted.err.join('\n')).toContain(STAND_IN_STOPS);
    expect(launchedSteps(s)).toEqual([`${OLD_ROW_POINT.reached} ${ownerSession(copy)}`]);
  });
});

describe('copies hold no path or name', () => {
  it('each resume point has one owner copy, and no copy holds a local path', () => {
    const files = copyFiles();

    const leaked = files.flatMap((file) => namesIn(readFileSync(join(COPIES_FOLDER, file), 'utf8'), LOCAL_PATH_ROOTS).map((root) => `${file} ${root}`));

    expect(files.sort()).toEqual([OLD_ROW_POINT, ...SETTLED_POINTS].map((point) => `${point.specId}.json`).sort());
    expect(leaked).toEqual([]);
  });

  it.skipIf(!existsSync(NAMES_FILE))('the owner copies hold no name of the names file', () => {
    const names = readFileSync(NAMES_FILE, 'utf8').split('\n').filter((line) => line.trim() !== '');

    const leaked = copyFiles().flatMap((file) => namesIn(readFileSync(join(COPIES_FOLDER, file), 'utf8'), names));

    expect(leaked).toEqual([]);
  });

  it('redaction keeps the stored names and replaces every text, place and name', () => {
    const secretPath = '/home/owner/repository/worktree';
    const data = {
      runId: 'ZZ-2-run-1',
      specId: 'ZZ-2',
      actor: 'analyst',
      step: 'clarify',
      stop: 'clarify',
      stopDetail: `asked in ${secretPath}`,
      queue: [{ kind: 'question', owner: 'analyst', noteActor: 'analyst', sessionId: 'owner-session', questions: [{ id: 'Q1', recommended: 'a', options: [{ id: 'a', label: 'Client Owner' }] }] }],
      sessions: { analyst: { role: 'actor', noteActor: 'analyst', sessionId: 'owner-session', worktree: secretPath } },
      writtenLines: [{ note: 'analyst', line: 'owner@mail.invalid wrote this' }],
      findings: { analyst: 'Client Owner said so' },
      postmortemEntry: 'Client Owner',
      notesFolder: secretPath,
      vaultName: 'OwnerVault',
    };

    const copy = redactedRow({ run_id: 'ZZ-2-run-1', spec_id: 'ZZ-2', status: 'suspended', pid: 1, data: JSON.stringify(data), updated_at: 1 });

    expect(namesIn(JSON.stringify(copy), [secretPath, 'Client Owner', 'owner@mail.invalid', 'OwnerVault', 'owner-session'])).toEqual([]);
    expect(copy.data).toMatchObject({
      runId: 'ZZ-2-run-1',
      stop: 'clarify',
      stopDetail: REDACTED_TEXT,
      queue: [{ questions: [{ id: 'Q1', recommended: 'a', options: [{ id: 'a', label: REDACTED_TEXT }] }] }],
      sessions: { analyst: { worktree: WORKTREE_MARK } },
      notesFolder: NOTES_FOLDER_MARK,
      vaultName: VAULT_NAME_MARK,
    });
  });
});
