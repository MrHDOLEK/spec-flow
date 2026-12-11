import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { HumanChannel } from '#engine/io';
import { SecretRedactor } from '#lib/secret-redaction';
import { ActorProcesses, LaunchLog, StallTimer } from '#adapters/coding-agent';
import type { DeskLines, DeskOutcome } from '#processes/spec-flow/operators';
import { memoryRunStore } from '#processes/spec-flow/storage/run-store.fixture.ts';
import {
  DESK_NOT_AVAILABLE,
  DESK_QUEUE_LIMIT,
  droppedLinesText,
  HELP_LINES,
  LINE_TOO_LONG,
  nameTheTold,
  OWNER_COMMANDS,
  OWNER_TOLD,
  QUEUE_FULL,
  toldOneReply,
  unknownCommandText,
} from '#processes/spec-flow/values';
import { type LocalRunControl, localRunControl } from '#command-line/start-up';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { freshSnapshot } from './run-snapshots.fixture.ts';

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Lines = { control: LocalRunControl; record: FakeFlowRecord; printed: string[]; type(line: string): void };

function lines(): Lines {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-owner-lines-'));
  const record = fakeFlowRecord('ZZ-7');
  folders.push(folder, record.folder.folder);
  const printed: string[] = [];
  const idle: { line?: (line: string) => void } = {};
  const terminal: HumanChannel = {
    present: true,
    choose: async (question) => ({ id: question.id, key: 'A', words: '' }),
    allowOrDeny: async () => 'deny',
    close: () => {},
    listen: (line) => {
      idle.line = line;
    },
    print: (line) => printed.push(line),
  };
  const control = localRunControl(
    {
      record,
      store: memoryRunStore(),
      terminal,
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 15,
      today: () => '2026-12-10',
      ...standInRunDeps(folder),
    },
    freshSnapshot('ZZ-7', false),
  );
  return { control, record, printed, type: (line) => idle.line?.(line) };
}

async function working(control: LocalRunControl, record: FakeFlowRecord, owner: string, noteActor = owner, role = 'actor'): Promise<void> {
  await record.folder.openNote(noteActor);
  control.apply({ kind: 'entry-set', field: 'sessions', key: owner, entry: { role, noteActor, sessionId: '' } });
  control.machine.stallTimers.set(owner, new StallTimer(15, () => {}, new SecretRedactor()));
}

async function toldLines(record: FakeFlowRecord, note: string): Promise<string[]> {
  const text = (await record.noteText(note)) ?? '';
  return text
    .split('\n')
    .filter((line) => line.includes(OWNER_TOLD))
    .map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''));
}

class StandInDesk implements DeskLines {
  readonly taken: string[] = [];
  stops = 0;
  readonly #work: (line: string) => Promise<DeskOutcome>;

  constructor(work: (line: string) => Promise<DeskOutcome> = async () => 'answered') {
    this.#work = work;
  }

  take(line: string): Promise<DeskOutcome> {
    this.taken.push(line);
    return this.#work(line);
  }

  interrupt(): boolean {
    return false;
  }

  stop(): void {
    this.stops += 1;
  }
}

function heldDesk(): { desk: StandInDesk; release(): void } {
  const gates: (() => void)[] = [];
  const desk = new StandInDesk(
    () =>
      new Promise<DeskOutcome>((resolve) => {
        gates.push(() => resolve('answered'));
      }),
  );
  return {
    desk,
    release: () => {
      for (const gate of gates.splice(0)) gate();
    },
  };
}

async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!(await done())) {
    if (Date.now() > deadline) expect(await done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function quiet(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((next) => setImmediate(next));
}

describe('desk routing', () => {
  it('desk routing: /status runs the status command', async () => {
    const { control, printed, type } = lines();
    const desk = new StandInDesk();
    control.seatDesk(desk);

    type('/status');
    await until(() => printed.length > 0);

    expect({ first: printed[0], taken: desk.taken }).toEqual({ first: control.statusLines()[0], taken: [] });
  });

  it('desk routing: the bare words come from the table', async () => {
    const { control, printed, type } = lines();
    const desk = new StandInDesk();
    control.seatDesk(desk);
    const alone = OWNER_COMMANDS.filter((row) => row.bare === 'alone').map((row) => row.name);

    for (const line of [...alone, 'status of the developer?', 'help me read the plan', 'tell developer x']) type(line);
    await until(() => desk.taken.length === 3);

    expect({ alone, help: HELP_LINES.every((line) => printed.includes(line)), taken: desk.taken }).toEqual({
      alone: ['status', 'help'],
      help: true,
      taken: ['status of the developer?', 'help me read the plan', 'tell developer x'],
    });
  });

  it('desk routing: with a desk, a / line with an unknown word goes to the desk', async () => {
    const { control, printed, type } = lines();
    const desk = new StandInDesk();
    control.seatDesk(desk);

    type('/tmp/a.log fails');
    await until(() => desk.taken.length === 1);

    expect({ taken: desk.taken, printed }).toEqual({ taken: ['/tmp/a.log fails'], printed: [] });
  });

  it('desk routing: with no desk, an unknown / word gets the command list and no note gets a line', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'developer');

    type('/stauts');
    await until(() => printed.length > 0);

    expect({ printed, told: await toldLines(record, 'developer') }).toEqual({ printed: [unknownCommandText('stauts')], told: [] });
  });

  it('desk routing: with no desk, a plain line reaches the one working actor whole', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'developer');

    type('developer looks stuck');
    await until(() => printed.length > 0);

    expect({ printed, told: await toldLines(record, 'developer') }).toEqual({
      printed: [toldOneReply('developer')],
      told: [`${OWNER_TOLD}developer looks stuck`],
    });
  });

  it('desk routing: with no desk and two working actors, a plain line asks for the name', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'S1', 'developer', 'slice');
    await working(control, record, 'S2', 'developer', 'slice');

    type('how far are you?');
    await until(() => printed.length > 0);

    expect({ printed, told: await toldLines(record, 'developer') }).toEqual({ printed: [nameTheTold(['S1', 'S2'])], told: [] });
  });

  it('desk routing: with no desk, a bare tell reaches the working actor whole', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'developer');

    type('tell developer x');
    await until(() => printed.length > 0);

    expect(await toldLines(record, 'developer')).toEqual([`${OWNER_TOLD}tell developer x`]);
  });

  it('desk routing: a line typed while the desk opens reaches the desk once it is set', async () => {
    const { control, type } = lines();
    const desk = new StandInDesk();
    control.awaitDesk();

    type('what does the analyst do?');
    await quiet();
    const beforeSeat = [...desk.taken];
    control.seatDesk(desk);
    await until(() => desk.taken.length === 1);

    expect({ beforeSeat, taken: desk.taken }).toEqual({ beforeSeat: [], taken: ['what does the analyst do?'] });
  });

  it('desk routing: a desk that does not open sends the line whole to the working actor and says the desk is not available', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'researcher');
    control.awaitDesk();

    type('how far is the run?');
    control.seatDesk(undefined);
    await until(() => printed.length === 2);

    expect({ printed, told: await toldLines(record, 'researcher') }).toEqual({
      printed: [DESK_NOT_AVAILABLE, toldOneReply('researcher')],
      told: [`${OWNER_TOLD}how far is the run?`],
    });
  });

  it('desk routing: a line over 8 KiB reaches no desk and no note', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'developer');
    const desk = new StandInDesk();
    control.seatDesk(desk);

    type('x'.repeat(9 * 1024));
    await until(() => printed.length > 0);

    expect({ printed, taken: desk.taken, told: await toldLines(record, 'developer') }).toEqual({ printed: [LINE_TOO_LONG], taken: [], told: [] });
  });

  it('desk routing: /tell waits behind the desk lines, so the notes keep the typed order', async () => {
    const { control, record, type } = lines();
    await working(control, record, 'developer');
    const gates: (() => void)[] = [];
    const desk = new StandInDesk(async (line) => {
      await new Promise<void>((resolve) => gates.push(resolve));
      await control.tell('developer', line);
      return 'answered';
    });
    control.seatDesk(desk);

    type('developer: use the cache');
    await until(() => gates.length === 1);
    type('/tell developer drop the cache');
    await quiet();
    for (const gate of gates.splice(0)) gate();
    await until(async () => (await toldLines(record, 'developer')).length === 2);

    expect(await toldLines(record, 'developer')).toEqual([`${OWNER_TOLD}developer: use the cache`, `${OWNER_TOLD}drop the cache`]);
  });

  it('desk routing: a sixth waiting line is not sent', async () => {
    const { control, printed, type } = lines();
    const { desk, release } = heldDesk();
    control.seatDesk(desk);

    type('line 0');
    await until(() => desk.taken.length === 1);
    for (let line = 1; line <= DESK_QUEUE_LIMIT + 1; line += 1) type(`line ${line}`);
    await until(() => printed.length > 0);
    const shown = [...printed];
    release();

    expect(shown).toEqual([QUEUE_FULL]);
  });

  it('desk routing: a suspend drops the waiting lines with one line', async () => {
    const { control, record, printed, type } = lines();
    await record.folder.openNote('analyst');
    const { desk, release } = heldDesk();
    control.seatDesk(desk);

    type('first');
    await until(() => desk.taken.length === 1);
    type('second');
    type('third');
    await quiet();
    await control.suspend('analyst', { stop: 'blocks', detail: 'held' });
    release();
    await quiet();

    expect({ printed, taken: desk.taken, stops: desk.stops }).toEqual({ printed: [droppedLinesText(2)], taken: ['first'], stops: 1 });
  });

  it('desk routing: a plain line typed after a suspend is not sent and no note gets a line', async () => {
    const { control, record, printed, type } = lines();
    await record.folder.openNote('analyst');
    await working(control, record, 'developer');
    const desk = new StandInDesk();
    control.seatDesk(desk);
    await control.suspend('analyst', { stop: 'blocks', detail: 'held' });

    type('developer looks stuck');
    await quiet();

    expect({ printed, taken: desk.taken, told: await toldLines(record, 'developer') }).toEqual({ printed: [droppedLinesText(1)], taken: [], told: [] });
  });

  it('desk routing: a desk that opens after a suspend is stopped and takes no line', async () => {
    const { control, record, type } = lines();
    await record.folder.openNote('analyst');
    const desk = new StandInDesk();
    control.awaitDesk();
    type('what does the analyst do?');
    await quiet();
    await control.suspend('analyst', { stop: 'blocks', detail: 'held' });

    control.seatDesk(desk);
    await quiet();

    expect({ stops: desk.stops, taken: desk.taken }).toEqual({ stops: 1, taken: [] });
  });

  it('desk routing: a /tell over 8 KiB reaches no note', async () => {
    const { control, record, printed, type } = lines();
    await working(control, record, 'developer');
    control.seatDesk(new StandInDesk());

    type(`/tell developer ${'x'.repeat(9 * 1024)}`);
    await until(() => printed.length > 0);

    expect({ printed, told: await toldLines(record, 'developer') }).toEqual({ printed: [LINE_TOO_LONG], told: [] });
  });

  it('desk routing: /help names each command of the table with its /', async () => {
    const { control, printed, type } = lines();
    control.seatDesk(new StandInDesk());

    type('/help');
    await until(() => printed.length > 0);

    expect(OWNER_COMMANDS.map((row) => printed.some((line) => line.startsWith(`/${row.name}`)))).toEqual([true, true, true, true]);
  });
});
