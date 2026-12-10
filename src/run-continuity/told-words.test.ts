import { SystemClock } from '#lib/clock';
import { SecretRedactor } from '#lib/secret-redaction';
import { rmSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { HELP_LINES, OWNER_TOLD, OWNER_TOLD_DELIVERED, toldHash, unknownCommandText } from '#processes/spec-flow/values';
import { checkWords, type ShownQuestion, type ToldWords } from '#engine/values';
import { fakeFlowRecord, type FakeFlowRecord } from './flow-record.fixture.ts';
import { askOwner, NoteInbox, ownerCommand, PromptQueue, type RunPlace, tellTo } from '#processes/spec-flow/operators';
import { LineChannel } from '#bridges/terminal-view';

const records: FakeFlowRecord[] = [];

async function record(): Promise<FakeFlowRecord> {
  const made = fakeFlowRecord('ZZ-4');
  records.push(made);
  await made.folder.openNote('researcher');
  await made.folder.openNote('developer');
  return made;
}

afterEach(() => {
  for (const made of records.splice(0)) rmSync(made.folder.folder, { recursive: true, force: true });
});

const SLICES: Record<string, string> = { S7: 'developer', S8: 'developer' };

function inbox(made: FakeFlowRecord, told: ToldWords[] = []): NoteInbox {
  return new NoteInbox({
    notes: made,
    noteOf: (owner) => SLICES[owner] ?? owner,
    told: (words) => told.push(words),
  });
}

async function logTexts(made: FakeFlowRecord, note: string): Promise<string[]> {
  const text = (await made.noteText(note)) ?? '';
  return text
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.replace(/^- [0-9-]+ [0-9:]+ — /, ''));
}

const CLARIFY = ['### R1 — Which cache?', '', '- **A. Keep it (recommended)**.', '', '**Answer:** —'].join('\n');

describe('words', () => {
  it('words: tell writes owner told into the note before the words wait', async () => {
    const made = await record();
    const box = inbox(made);
    const waitingAtWrite: number[] = [];
    const write = made.noteLog;
    made.noteLog = async (note, line) => {
      waitingAtWrite.push(box.waiting('researcher').length);
      await write(note, line);
    };
    const told = await box.tell('researcher', 'add the line zz-told to Work');
    expect(waitingAtWrite).toEqual([0]);
    expect(told).toEqual({ asker: 'researcher', words: 'add the line zz-told to Work', hash: toldHash('researcher', 'add the line zz-told to Work') });
    expect(box.waiting('researcher')).toEqual([told]);
    expect((await logTexts(made, 'researcher')).at(-1)).toBe(`${OWNER_TOLD}add the line zz-told to Work`);
  });

  it('words: told during clarify leave the answer open', async () => {
    const made = await record();
    await made.setSection('researcher', 'Clarify', CLARIFY);
    const box = inbox(made);
    await box.tell('researcher', 'A. Keep it');
    expect(await made.clarify('researcher')).toBe(CLARIFY);
    const shown: ShownQuestion[] = [];
    const asked = await askOwner({
      record: made,
      queue: new PromptQueue({
        clock: new SystemClock(),
        terminal: {
          present: true,
          choose: async (question) => {
            shown.push(question);
            return { id: question.id, key: 'A', words: 'keep' };
          },
          allowOrDeny: async () => 'deny',
          close: () => {},
        },
        permissionMinutes: 10,
      }),
      suspender: { suspend: async () => {} },
      asker: { owner: 'researcher', sessionId: 's-1' },
      actor: 'researcher',
      questions: [{ id: 'R1', options: [{ key: 'A', label: 'keep' }], recommended: 'A' }],
      waits: () => true,
      today: '2026-12-05',
    });
    expect(asked.kind).toBe('answered');
    expect(shown.map((question) => question.id)).toEqual(['R1']);
  });

  it('words: a callback takes the words once and the run writes owner told delivered', async () => {
    const made = await record();
    const box = inbox(made);
    const told = await box.tell('researcher', 'look at G54');
    expect(box.take('researcher')).toEqual([told]);
    expect(box.take('researcher')).toEqual([]);
    expect(box.waiting('researcher')).toEqual([]);
    await box.delivered(told);
    expect((await logTexts(made, 'researcher')).slice(-2)).toEqual([`${OWNER_TOLD}look at G54`, `${OWNER_TOLD_DELIVERED}${told.hash}`]);
  });

  it('words: two callbacks at once deliver one tell once', async () => {
    const made = await record();
    const box = inbox(made);
    await box.tell('researcher', 'look at G54');
    const callback = async () => {
      await Promise.resolve();
      const taken = box.take('researcher');
      for (const told of taken) await box.delivered(told);
      return taken.length;
    };
    expect(await Promise.all([callback(), callback()])).toEqual(expect.arrayContaining([1, 0]));
    const delivered = (await logTexts(made, 'researcher')).filter((line) => line.startsWith(OWNER_TOLD_DELIVERED));
    expect(delivered).toHaveLength(1);
  });

  it('words: a start keeps out words taken and not yet delivered', async () => {
    const made = await record();
    const box = inbox(made);
    await box.tell('researcher', 'one');
    await box.tell('researcher', 'two');
    const [first] = box.take('researcher');
    await box.tell('researcher', 'three');
    expect((await box.requeue('researcher')).map((told) => told.words)).toEqual(['three']);
    if (first) await box.delivered(first);
    expect((await inbox(made).requeue('researcher')).map((told) => told.words)).toEqual(['two', 'three']);
  });

  it('words: words that start with @ stay with the actor they were told to', async () => {
    const made = await record();
    const box = inbox(made);
    await box.tell('developer', '@types/node is pinned');
    await box.tell('S7', '@S8 owns notes.ts');
    await made.outsideLog('developer', `${OWNER_TOLD}@types/node is pinned too`);
    expect((await logTexts(made, 'developer')).slice(-3)).toEqual([
      `${OWNER_TOLD}@developer @types/node is pinned`,
      `${OWNER_TOLD}@S7 @S8 owns notes.ts`,
      `${OWNER_TOLD}@types/node is pinned too`,
    ]);
    const resumed = inbox(made);
    expect((await resumed.requeue('developer')).map((told) => told.words)).toEqual(['@types/node is pinned', '@types/node is pinned too']);
    expect((await resumed.requeue('S7')).map((told) => told.words)).toEqual(['@S8 owns notes.ts']);
    expect((await resumed.requeue('S8')).map((told) => told.words)).toEqual([]);
  });

  it('words: a suspend before delivery delivers once after the resume', async () => {
    const made = await record();
    await inbox(made).tell('researcher', 'first words');
    await inbox(made).tell('researcher', 'first words');
    const resumed = inbox(made);
    const waiting = await resumed.requeue('researcher');
    expect(waiting.map((told) => told.words)).toEqual(['first words', 'first words']);
    for (const told of resumed.take('researcher')) await resumed.delivered(told);
    const again = inbox(made);
    expect(await again.requeue('researcher')).toEqual([]);
    const delivered = (await logTexts(made, 'researcher')).filter((line) => line.startsWith(OWNER_TOLD_DELIVERED));
    expect(delivered).toHaveLength(2);
  });

  it('words: words to a slice go into the developer note with the slice name, and wait for that slice only', async () => {
    const made = await record();
    const box = inbox(made);
    await box.tell('S7', 'stop at task 43');
    await box.tell('developer', 'join after S7');
    expect((await logTexts(made, 'developer')).slice(-2)).toEqual([
      `${OWNER_TOLD}@S7 stop at task 43`,
      `${OWNER_TOLD}join after S7`,
    ]);
    const resumed = inbox(made);
    expect((await resumed.requeue('S7')).map((told) => told.words)).toEqual(['stop at task 43']);
    expect((await resumed.requeue('S8')).map((told) => told.words)).toEqual([]);
    expect((await resumed.requeue('developer')).map((told) => told.words)).toEqual(['join after S7']);
  });

  it('words: words follow the rules of an answer, one line and no backslash pair', async () => {
    const made = await record();
    const told: ToldWords[] = [];
    const box = inbox(made, told);
    await expect(box.tell('researcher', 'a \\n b')).rejects.toThrow('A backslash before n or t');
    await expect(box.tell('researcher', '   ')).rejects.toThrow('An answer needs words');
    const kept = await box.tell('researcher', 'two\nlines');
    expect(kept.words).toBe('two lines');
    expect(told).toEqual([kept]);
  });
});

describe('tell roles', () => {
  it('tell roles: tell developer 2 reaches S2 only', async () => {
    const slices = place(['S1', 'S2'], ['analyst', 'developer', 'S1', 'S2']);

    const reply = await ownerCommand('tell developer 2 fix X', slices.run);

    expect({ reply, told: slices.told }).toEqual({ reply: ['told S2, waiting for its next tool call'], told: ['S2: fix X'] });
  });

  it('tell roles: tell critic of architect reaches the critic, and a lens critic its own session', async () => {
    const critics = place(['architect-critic', 'architect-boundary-scale'], ['architect', 'architect-critic', 'architect-boundary-scale']);

    await ownerCommand('tell critic of architect fix X', critics.run);
    await ownerCommand('tell critic of architect: scale count the files', critics.run);

    expect(critics.told).toEqual(['architect-critic: fix X', 'architect-boundary-scale: count the files']);
  });

  it('tell roles: tell developer with no number still reaches each slice at work, and a role with no words gives the usage', async () => {
    const slices = place(['S1', 'S2'], ['analyst', 'developer', 'S1', 'S2']);

    const replies = [await ownerCommand('tell developer fix X', slices.run), await ownerCommand('tell developer 2', slices.run)];

    expect({ replies, told: slices.told }).toEqual({
      replies: [['told S1, S2, waiting for their next tool call'], ['/tell needs words: /tell [<actor>] <words>']],
      told: ['S1: fix X', 'S2: fix X'],
    });
  });

  it("tell roles: the desk's forward to a pane role reaches the stored key of that role with the whole line", async () => {
    const working = place(['S1', 'S2', 'architect-critic'], ['architect', 'developer', 'S1', 'S2', 'architect-critic']);

    const outcomes = [await tellTo(working.run, 'developer 2', 'developer 2: fix X'), await tellTo(working.run, 'critic of architect', 'critic of architect: fix Y')];

    expect({ outcomes, told: working.told }).toEqual({
      outcomes: [
        { kind: 'told', reply: 'told S2, waiting for its next tool call' },
        { kind: 'told', reply: 'told architect-critic, waiting for its next tool call' },
      ],
      told: ['S2: developer 2: fix X', 'architect-critic: critic of architect: fix Y'],
    });
  });
});

function place(working: string[], known: string[] = ['analyst', 'researcher', 'developer', 'S7', 'S8'], finished: string[] = []) {
  const told: string[] = [];
  const run: RunPlace = {
    statusLines: () => ['ZZ-4 running, actor researcher, step work'],
    working: () => working,
    known: () => known,
    finished: () => finished,
    slicesAtWork: (actor) => (actor === 'developer' ? working.filter((owner) => /^S\d+$/.test(owner)) : []),
    tell: async (owner, words) => {
      told.push(`${owner}: ${words}`);
      return { asker: owner, words, hash: 'h' };
    },
    rename: async () => [],
  };
  return { run, told };
}

describe('words reader', () => {
  it('words: status, help and tell between prompts', async () => {
    const one = place(['researcher']);
    expect(await ownerCommand('status', one.run)).toEqual(['ZZ-4 running, actor researcher, step work']);
    expect(await ownerCommand('help', one.run)).toEqual(HELP_LINES);
    expect(await ownerCommand('tell add zz-told', one.run)).toEqual(['told researcher, waiting for its next tool call']);
    expect(await ownerCommand('tell developer join later', one.run)).toEqual(['told developer, waiting for its next tool call']);
    expect(one.told).toEqual(['researcher: add zz-told', 'developer: join later']);
    expect(await ownerCommand('', one.run)).toEqual([]);
    expect(await ownerCommand('stop now', one.run)).toEqual([unknownCommandText('stop')]);
    expect(await ownerCommand('tell', one.run)).toEqual(['/tell needs words: /tell [<actor>] <words>']);
    expect(await ownerCommand('tell analyst', one.run)).toEqual(['/tell needs words: /tell [<actor>] <words>']);
    expect(one.told).toEqual(['researcher: add zz-told', 'developer: join later']);
  });

  it('words: tell to a finished actor is refused, and to one still to come waits for its start', async () => {
    const run = place(['researcher'], undefined, ['analyst']);
    expect(await ownerCommand('tell analyst look again', run.run)).toEqual([
      'analyst is finished. /tell goes to an actor at work or still to come.',
    ]);
    expect(await ownerCommand('tell developer start from G54', run.run)).toEqual(['told developer, waiting for its next tool call']);
    expect(run.told).toEqual(['developer: start from G54']);
  });

  it('words: tell with several actors at work, or none, asks for the name', async () => {
    const two = place(['S7', 'S8']);
    expect(await ownerCommand('tell go on', two.run)).toEqual(['name the actor: /tell <actor> <words>, one of S7, S8']);
    expect(await ownerCommand('tell S8 go on', two.run)).toEqual(['told S8, waiting for its next tool call']);
    const none = place([]);
    expect(await ownerCommand('tell go on', none.run)).toEqual(['name the actor: /tell <actor> <words>, one of analyst, researcher, developer, S7, S8']);
    const refusal = checkWords('a \\n b');
    const message = refusal.kind === 'refused' ? refusal.message : 'checkWords passed the escape pair';
    const refusing = place(['researcher']);
    refusing.run.tell = async () => {
      throw new Error(message);
    };
    expect(await ownerCommand('tell a \\n b', refusing.run)).toEqual([message]);
  });

  it('words: the reader hands a line between prompts to the words, and a line during a prompt to the prompt', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let shown = '';
    output.on('data', (chunk) => {
      shown += String(chunk);
    });
    const terminal = new LineChannel(input, output, new SecretRedactor());
    const idle: string[] = [];
    terminal.listen((line) => idle.push(line));
    input.write('status\n');
    await until(() => idle.length === 1);
    const chosen = terminal.choose(
      { id: 'Q1', text: 'Q1?', options: [{ key: 'A', label: 'one' }], recommended: 'A' },
      new AbortController().signal,
    );
    input.write('1\n');
    input.write('\n');
    expect(await chosen).toEqual({ id: 'Q1', key: 'A', words: 'one' });
    input.write('help\n');
    await until(() => idle.length === 2);
    expect(idle).toEqual(['status', 'help']);
    expect(shown).toContain('Q1?');
    terminal.close();
  });

  it('words: answers typed ahead for a batch of questions all go to the batch', async () => {
    const input = new PassThrough();
    const terminal = new LineChannel(input, new PassThrough(), new SecretRedactor());
    const idle: string[] = [];
    terminal.listen((line) => idle.push(line));
    const queue = new PromptQueue({ clock: new SystemClock(), terminal, permissionMinutes: 10 });
    const asked = queue.askQuestions({ owner: 'analyst', sessionId: 's-1' }, [
      { id: 'Q1', text: 'Q1?', options: [{ key: 'A', label: 'one' }], recommended: 'A' },
      { id: 'Q2', text: 'Q2?', options: [{ key: 'B', label: 'two' }], recommended: 'B' },
    ]);
    input.write('1\n\n1\n\n');
    const stillAsking = new Promise((resolve) => setTimeout(() => resolve('still asking'), 1000));
    expect(await Promise.race([asked, stillAsking])).toEqual({
      kind: 'answered',
      answers: [
        { id: 'Q1', key: 'A', words: 'one' },
        { id: 'Q2', key: 'B', words: 'two' },
      ],
    });
    expect(idle).toEqual([]);
    terminal.close();
  });

  it('words: a line typed after a timed-out prompt goes to the words', async () => {
    const input = new PassThrough();
    const terminal = new LineChannel(input, new PassThrough(), new SecretRedactor());
    const idle: string[] = [];
    terminal.listen((line) => idle.push(line));
    const queue = new PromptQueue({ clock: new SystemClock(), terminal, permissionMinutes: 0.001 });
    const asked = await queue.askPermission({ owner: 'developer', sessionId: 's-1' }, { tool: 'Bash', inputText: 'ls', inputHash: 'h', title: '' });
    expect(asked).toEqual({ kind: 'away', reason: 'timeout' });
    input.write('status\n');
    await until(() => idle.length === 1);
    expect(idle).toEqual(['status']);
    terminal.close();
  });
});

async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!done()) {
    if (Date.now() > deadline) expect(done(), 'waited 2 s').toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
