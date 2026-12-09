import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { specKitArchive, specKitSource } from '../adapters/spec-kit-files/index.ts';
import type { KeyedParts } from '../core/process-engine/api/index.ts';
import { notFound } from '../core/process-engine/io/index.ts';
import type { MemoryVersionHistory } from '../core/process-engine/io/version-history.fixture.ts';
import { sequencesAfter } from '../core/process-engine/reducers/index.ts';
import type { SequenceFacts } from '../core/process-engine/values/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { ScriptedTerminal } from '../run-continuity/actor-script.fixture.ts';
import { type FakeFlowRecord, fakeFlowRecord } from '../run-continuity/flow-record.fixture.ts';
import { specFlow } from '../processes/spec-flow/dsl/index.ts';
import { ARCHIVE_QUESTION, CLOSE_ITEM, CLOSE_SEQUENCE, lineText, logLines, SPEC_KIT } from '../processes/spec-flow/values/index.ts';
import { finishedNotes, type LegacyEngine, legacyEngine } from '../run-continuity/legacy-engine.fixture.ts';
import { freshSnapshot } from '../run-continuity/run-snapshots.fixture.ts';
import type { RunSnapshot } from '../processes/spec-flow/values/index.ts';

const CONSTITUTION = 'Every module holds one concept.';

const engines: LegacyEngine[] = [];

function keyedParts(): KeyedParts {
  return {
    contextSources: { [SPEC_KIT.source]: specKitSource(SPEC_KIT.source, SPEC_KIT.folder) },
    postActions: { [SPEC_KIT.archive]: specKitArchive({ key: SPEC_KIT.archive, folder: SPEC_KIT.folder, place: SPEC_KIT.archivePlace, redactor: new SecretRedactor() }) },
  };
}

const KIT_FILE = `${SPEC_KIT.folder}/memory/constitution.md`;
const TODAY = '2026-12-08';
const YES = { key: 'yes', words: '' };
const NO = { key: 'no', words: '' };

async function closingRecord(): Promise<FakeFlowRecord> {
  const record = fakeFlowRecord('ZZ-1', { step: 'qa', status: 'doing' });
  await finishedNotes(record, ['analyst', 'researcher', 'architect', 'developer']);
  return record;
}

function kitOnDisk(record: FakeFlowRecord, file = 'constitution.md'): void {
  const { workingFolder } = record.actionPlace().place;
  mkdirSync(join(workingFolder, SPEC_KIT.folder, 'memory'), { recursive: true });
  writeFileSync(join(workingFolder, SPEC_KIT.folder, 'memory', file), CONSTITUTION);
}

async function kitCommitted(record: FakeFlowRecord): Promise<void> {
  const history = record.folder.ports.history as MemoryVersionHistory;
  await history.addWorkingCopy(record.folder.folder, 'ZZ-1', '/close-copy');
  history.change(KIT_FILE, CONSTITUTION);
  await history.commitPaths('/close-copy', [KIT_FILE], 'close');
}

function answeredSnapshot(facts: SequenceFacts): RunSnapshot {
  return { ...freshSnapshot('ZZ-1', false), sequences: sequencesAfter(undefined, { kind: 'facts-read', sequence: CLOSE_SEQUENCE, facts }) };
}

async function closed(record: FakeFlowRecord, terminal: ScriptedTerminal, snapshot = freshSnapshot('ZZ-1', false)): Promise<LegacyEngine> {
  const made = legacyEngine(record, specFlow, snapshot, { terminal, keyedParts: keyedParts() });
  engines.push(made);
  await made.engine.baseline();
  await made.engine.runUntil('postmortem');
  return made;
}

async function archiveLines(record: FakeFlowRecord): Promise<string[]> {
  return logLines(await record.noteText('qa'))
    .map(lineText)
    .filter((line) => line.startsWith('archive') || line.startsWith(SPEC_KIT.archive));
}

async function archivedText(record: FakeFlowRecord, path: string): Promise<string | undefined> {
  const text = await record.folder.ports.documents.run('read', { path });
  return notFound(text) ? undefined : text;
}

afterEach(() => {
  for (const made of engines.splice(0)) made.cleanUp();
});

describe('critic turn carries no Spec Kit file', () => {
  it("the analyst's work turn carries the Spec Kit files of the work place, and its critic's turn carries none", async () => {
    const record = fakeFlowRecord('ZZ-1', { step: 'analyst', status: 'doing' });
    const { workingFolder } = record.actionPlace().place;
    mkdirSync(join(workingFolder, SPEC_KIT.folder, 'memory'), { recursive: true });
    writeFileSync(join(workingFolder, SPEC_KIT.folder, 'memory', 'constitution.md'), `# Constitution\n\n${CONSTITUTION}\n`);
    const made = legacyEngine(record, specFlow, freshSnapshot('ZZ-1', false), { keyedParts: keyedParts() });
    engines.push(made);
    await made.engine.baseline();

    await made.engine.runUntil('analyst');

    const work = made.launches.filter((step) => step.role === 'actor' && step.step === 'work');
    const critic = made.launches.filter((step) => step.role === 'critic');
    expect(work.map((step) => step.prompt.includes(CONSTITUTION))).toEqual([true]);
    expect(critic.length).toBeGreaterThan(0);
    expect(critic.some((step) => step.prompt.includes(CONSTITUTION))).toBe(false);
  });
});

describe('archive question at the close', () => {
  it('the close asks nothing and writes no archive line when the Spec Kit folder holds no Markdown file', async () => {
    const record = await closingRecord();
    kitOnDisk(record, 'notes.txt');
    const terminal = new ScriptedTerminal([]);

    await closed(record, terminal);

    expect(terminal.shown).not.toContain(ARCHIVE_QUESTION.text);
    expect(await archiveLines(record)).toEqual([]);
  });

  it('a yes archives the committed files and writes the decision line and the archive line', async () => {
    const record = await closingRecord();
    kitOnDisk(record);
    await kitCommitted(record);

    await closed(record, new ScriptedTerminal([YES]));

    expect(await archiveLines(record)).toEqual([`archive: yes, to ${SPEC_KIT.archivePlace}, ${TODAY}`, `${SPEC_KIT.archive}: 1 files archived to ${SPEC_KIT.archivePlace}/ZZ-1`]);
    expect(await archivedText(record, `${SPEC_KIT.archivePlace}/ZZ-1/memory/constitution.md`)).toBe(CONSTITUTION);
  });

  it('a no skips the archive and writes only the decision line', async () => {
    const record = await closingRecord();
    kitOnDisk(record);
    await kitCommitted(record);

    await closed(record, new ScriptedTerminal([NO]));

    expect(await archiveLines(record)).toEqual([`archive: no, ${TODAY}`]);
    expect(await archivedText(record, `${SPEC_KIT.archivePlace}/ZZ-1.md`)).toBeUndefined();
  });

  it('an away owner means no', async () => {
    const record = await closingRecord();
    kitOnDisk(record);
    await kitCommitted(record);

    await closed(record, new ScriptedTerminal([], false));

    expect(await archiveLines(record)).toEqual([`archive: no, ${TODAY}`]);
  });

  it('a yes whose close commit holds no Spec Kit file writes that nothing was archived and why', async () => {
    const record = await closingRecord();
    kitOnDisk(record);

    await closed(record, new ScriptedTerminal([YES]));

    expect(await archiveLines(record)).toEqual([
      `archive: yes, to ${SPEC_KIT.archivePlace}, ${TODAY}`,
      `archive: nothing archived, the close commit holds no Markdown file under ${SPEC_KIT.folder}, ${TODAY}`,
    ]);
  });

  it('an --archive-to answer of the start asks nothing and writes its decision line once', async () => {
    const record = await closingRecord();
    kitOnDisk(record);
    await kitCommitted(record);
    const terminal = new ScriptedTerminal([]);

    await closed(record, terminal, answeredSnapshot({ archiveChosen: true, archivePlace: 'Knowledge/Kits' }));

    expect(terminal.shown).not.toContain(ARCHIVE_QUESTION.text);
    expect(await archiveLines(record)).toEqual([`archive: yes, to Knowledge/Kits, ${TODAY}`, `${SPEC_KIT.archive}: 1 files archived to Knowledge/Kits/ZZ-1`]);
  });
});

describe('archive skipped on no', () => {
  it('a stored no marks the archive item done before the worktree item with one line, and the archive never runs', async () => {
    const record = await closingRecord();
    kitOnDisk(record);
    await kitCommitted(record);

    const made = await closed(record, new ScriptedTerminal([]), answeredSnapshot({ archiveChosen: false }));

    expect(await archiveLines(record)).toEqual([`archive: no, ${TODAY}`]);
    expect(await archivedText(record, `${SPEC_KIT.archivePlace}/ZZ-1.md`)).toBeUndefined();
    expect(made.control.snapshot.sequences?.[CLOSE_SEQUENCE]?.done.slice(-2)).toEqual([SPEC_KIT.archive, CLOSE_ITEM.worktreeClosed]);
  });
});
