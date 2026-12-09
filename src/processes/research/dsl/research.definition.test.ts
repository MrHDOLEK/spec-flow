import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExecutionRegistry, type HumanChannel, type ProcessEntryParts } from '#engine/api';
import { MemoryExecutionStores } from '#engine/storage/execution-store.fixture.ts';
import { FolderLocks, type LockPolicy, type Locks } from '#lib/folder-lock';
import { ManualClock } from '#lib/clock';
import { specFlow } from '#processes/spec-flow/dsl';
import { researchEntry } from '../api/index.ts';
import { standInResearchRunners } from '../api/research-runners.fixture.ts';
import { RESEARCH_STORAGE } from '../storage/index.ts';
import { RESEARCH_RUNNERS, RESEARCHER_STEP } from '../values/index.ts';
import { research } from './index.ts';

const TOPIC = 'lock-free queues';
const OWN_PID = 4242;
const OTHER_PID = 4343;
const REPORT = 'a report with its sources';
const SENT_BACK = 'the second source is missing';
const REPORTING = [RESEARCHER_STEP, RESEARCH_RUNNERS.researcher].join(': ');
const CHECKING = 'check: second-model';

class OpenLocks implements Locks {
  tryTake(): boolean {
    return true;
  }

  release(): void {}

  hold<T>(_name: string, _policy: LockPolicy, _token: string, work: () => Promise<T>): Promise<T> {
    return work();
  }
}

const ABSENT_HUMAN: HumanChannel = {
  present: false,
  choose: () => Promise.reject(new Error('no human here')),
  allowOrDeny: () => Promise.reject(new Error('no human here')),
  close: () => undefined,
};

function entryParts(stores: MemoryExecutionStores, registry: ExecutionRegistry): ProcessEntryParts {
  return { stores, registry, locks: new OpenLocks(), clock: new ManualClock(), ownPid: OWN_PID, stateFolder: '/state', human: ABSENT_HUMAN, print: () => undefined, signal: new AbortController().signal };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function stateFolder(): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'research-locks-')));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function lockedParts(stores: MemoryExecutionStores, ownPid: number, folder: string, signal: AbortSignal): ProcessEntryParts {
  const clock = new ManualClock();
  const locks = new FolderLocks({ clock, alive: () => true, ownPid });
  return { stores, registry: new ExecutionRegistry(), locks, clock, ownPid, stateFolder: folder, human: ABSENT_HUMAN, print: () => undefined, signal };
}

describe('research definition on DirectHost', () => {
  it('runs one execution from the claim to the end: the two turns, the second opinion and its row in research_snapshots', async () => {
    const stores = new MemoryExecutionStores();
    const registry = new ExecutionRegistry();
    const runners = standInResearchRunners(['accepted']);
    const entry = researchEntry({ definition: research, runners, cwd: '/topic-place', alive: () => false });

    const result = await entry(TOPIC, entryParts(stores, registry));

    const rows = await stores.open('research_snapshots', RESEARCH_STORAGE.codec).every();
    expect({ result, launched: runners.launched, rows, held: registry.holds('/state/locks/research-lock-free-queues.lock') }).toEqual({
      result: { status: 'success' },
      launched: [REPORTING, CHECKING],
      rows: [
        {
          id: expect.stringMatching(/^research-lock-free-queues-/),
          key: 'research-lock-free-queues',
          topic: TOPIC,
          status: 'success',
          pid: OWN_PID,
          step: 'done',
          report: 'a report with its sources',
          verdict: 'accepted',
          marks: ['report written'],
          findings: [],
          stops: [],
          sessions: { researcher: 'stand-in-session', check: 'scripted-session' },
        },
      ],
      held: false,
    });
  });

  it('sends a report that the second model refuses back to the first step with the findings', async () => {
    const runners = standInResearchRunners([SENT_BACK, 'accepted']);
    const entry = researchEntry({ definition: research, runners, cwd: '/topic-place', alive: () => false });

    const result = await entry(TOPIC, entryParts(new MemoryExecutionStores(), new ExecutionRegistry()));

    expect({ result, launched: runners.launched, lastPrompt: runners.prompts.at(-1) }).toEqual({
      result: { status: 'success' },
      launched: [REPORTING, CHECKING, REPORTING, CHECKING],
      lastPrompt: expect.stringContaining(SENT_BACK),
    });
  });

  it('keeps a research whose check turn failed as a suspended row with the paid report', async () => {
    const stores = new MemoryExecutionStores();
    const entry = researchEntry({ definition: research, runners: standInResearchRunners([{ kind: 'breaks' }]), cwd: '/topic-place', alive: () => false });

    const result = await entry(TOPIC, entryParts(stores, new ExecutionRegistry()));

    const rows = await stores.open('research_snapshots', RESEARCH_STORAGE.codec).every();
    expect({ result, rows: rows.map((row) => [row.status, row.step, row.report]) }).toEqual({
      result: { status: 'suspended', stop: 'check-failed', detail: 'the check turn failed: the scripted runner broke' },
      rows: [['suspended', 'check', REPORT]],
    });
  });

  it('resumes a research whose check turn failed with the check alone over the kept report', async () => {
    const stores = new MemoryExecutionStores();
    const registry = new ExecutionRegistry();
    await researchEntry({ definition: research, runners: standInResearchRunners([{ kind: 'breaks' }]), cwd: '/topic-place', alive: () => false })(TOPIC, entryParts(stores, registry));
    const later = standInResearchRunners(['accepted'], 'a report that nobody paid for');

    const result = await researchEntry({ definition: research, runners: later, cwd: '/topic-place', alive: () => false })(TOPIC, entryParts(stores, registry));

    const rows = await stores.open('research_snapshots', RESEARCH_STORAGE.codec).every();
    expect({ result, launched: later.launched, rows: rows.map((row) => [row.status, row.report]) }).toEqual({ result: { status: 'success' }, launched: [CHECKING], rows: [['success', REPORT]] });
  });

  it('refuses a second entry on the same topic with the held text while the first entry holds the folder lock', async () => {
    const stores = new MemoryExecutionStores();
    const folder = stateFolder();
    const holding = standInResearchRunners([{ kind: 'works' }]);
    const stop = new AbortController();
    const first = researchEntry({ definition: research, runners: holding, cwd: '/topic-place', alive: () => true })(TOPIC, lockedParts(stores, OWN_PID, folder, stop.signal));
    cleanups.push(() => stop.abort());
    await vi.waitFor(() => expect(holding.launched).toContain(CHECKING));
    const second = researchEntry({ definition: research, runners: standInResearchRunners([]), cwd: '/topic-place', alive: () => true });

    const result = await second(TOPIC, lockedParts(stores, OTHER_PID, folder, new AbortController().signal));

    stop.abort();
    await first;
    expect(result).toEqual({ status: 'refused', message: 'the research research-lock-free-queues is held by another process' });
  });

  it('refuses a topic that its subject form does not hold, before any claim', async () => {
    const runners = standInResearchRunners([]);
    const entry = researchEntry({ definition: research, runners, cwd: '/topic-place', alive: () => false });

    const result = await entry('../outside', entryParts(new MemoryExecutionStores(), new ExecutionRegistry()));

    expect({ result, launched: runners.launched }).toEqual({ result: { status: 'refused', message: expect.stringContaining('not a research topic') }, launched: [] });
  });
});

describe('research table', () => {
  it('two processes keep their tables: research names research_snapshots, the stored-names literal, and not the table of the first process', () => {
    const tables = { research: research.state?.table, specFlow: specFlow.state?.table };

    expect(tables.research).toBe('research_snapshots');
    expect(tables.research).not.toBe(tables.specFlow);
  });
});
