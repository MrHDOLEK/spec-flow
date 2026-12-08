import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT } from '../cli.ts';
import { sectionBody } from '../flow-record/note-format.ts';
import { ScriptedTerminal } from '../mastra/workflows/actor-script.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { cleanScenes, opened, scene, specPath, TICKET } from './join-scene.fixture.ts';
import type { ToolAct, ToolScript } from './tool-launch.fixture.ts';
import type { VaultScene } from './vault-scene.fixture.ts';

afterEach(cleanScenes);

const UNTIL_ARCHITECT = ['--autonomy', 'auto-until-architect'];

const LAYOUT = {
  questions: [
    {
      id: 'Q1',
      kind: 'design',
      ownerText: 'Which layout?',
      options: [
        { key: 'A', label: 'flat', ownerLabel: 'flat' },
        { key: 'B', label: 'nested', ownerLabel: 'nested' },
      ],
      recommended: 'A',
    },
  ],
};

type Watched = { answering: string[]; flags: Record<string, string> };

function askingOnce(s: VaultScene, askers: readonly string[]): Watched {
  const watched: Watched = { answering: [], flags: {} };
  const entries = new Map<string, number>();
  s.script = async (act: ToolAct) => {
    const actor = act.step.noteActor;
    if (act.step.role !== 'actor' || act.step.step !== 'work') return undefined;
    const flags = flagLines(s);
    watched.answering.push(`${actor} ${flags.startsWith('auto: true')}`);
    watched.flags[actor] = flags;
    const entry = (entries.get(actor) ?? 0) + 1;
    entries.set(actor, entry);
    if (askers.filter((asker) => asker === actor).length < entry) return undefined;
    const id = `Q${entry}`;
    const kept = sectionBody(s.note(TICKET, actor), 'Clarify');
    await act.call('set_section', { section: 'Clarify', body: `${kept}\n\n### ${id} — Which layout?\n\n**Answer:** —\n` });
    await act.call('ask_owner', { questions: LAYOUT.questions.map((question) => ({ ...question, id })) });
    return undefined;
  };
  return watched;
}

function stopsOnceAt(s: VaultScene, stopper: string): void {
  const script = s.script;
  let stopped = false;
  s.script = async (act: ToolAct) => {
    if (act.step.noteActor !== stopper || act.step.step !== 'work' || stopped) return script?.(act);
    stopped = true;
    await act.call('stop', { name: 'blocks', line: 'the brief needs a decision' });
    return { kind: 'ended', sessionId: '', text: '' };
  };
}

const ENDED = { kind: 'ended', sessionId: '', text: '' } as const;

const FINAL_REVIEW_REFUSED = "refused: the run's answer policy has no final review";

function analystWork(script: ToolScript): ToolScript {
  return async (act) => (act.step.noteActor === 'analyst' && act.step.role === 'actor' && act.step.step === 'work' ? script(act) : undefined);
}

function answersTheQuestion(s: VaultScene): string[] {
  const script = s.script;
  const atClose: string[] = [];
  s.script = async (act: ToolAct) => {
    if (act.step.role === 'close') atClose.push(flagLines(s));
    if (act.step.noteActor !== 'analyst' || act.step.role !== 'actor' || act.step.step === 'work') return script?.(act);
    if (act.step.step === 'settle') await act.call('note_log', { line: 'critique settled' });
    await act.call('set_section', { section: 'Feedback', body: 'question answered: flat' });
    await act.call('note_log', { line: 'feedback written' });
    return ENDED;
  };
  return atClose;
}

async function asksTwo(act: ToolAct): Promise<void> {
  await act.call('set_section', { section: 'Clarify', body: `### Q1 — Which layout?\n\n**Answer:** —\n\n### Q2 — Which failure do we accept?\n\n**Answer:** —\n` });
  await act.call('ask_owner', {
    questions: [
      { ...LAYOUT.questions[0], id: 'Q1' },
      { ...LAYOUT.questions[0], id: 'Q2', kind: 'risk', ownerText: 'Which failure do we accept?' },
    ],
  });
}

function withoutAutoLine(s: VaultScene): void {
  writeFileSync(specPath(s), readFileSync(specPath(s), 'utf8').replace(/^auto: true\n/m, ''));
}

function flagLines(s: VaultScene): string {
  return readFileSync(specPath(s), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('auto: ') || line.startsWith('autonomy: '))
    .join(', ');
}

describe('auto-until-architect', { timeout: PROCESS_TEST_MS }, () => {
  it('run: agents answer before the architect, the leaving round at the architect asks each assumed answer, and the architect asks the owner', async () => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, ['analyst', 'architect']);
    const terminal = new ScriptedTerminal([
      { key: 'keep', words: 'fine' },
      { key: 'B', words: 'nested please' },
    ]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.err).toEqual([]);
    expect(started.code).toBe(EXIT.done);
    expect(watched.answering).toEqual(['analyst true', 'researcher true', 'architect false', 'developer false', 'qa false']);
    expect(watched.flags).toMatchObject({ analyst: 'auto: true, autonomy: auto-until-architect', architect: 'autonomy: auto-until-architect' });
    expect(terminal.shown).toHaveLength(2);
    expect(terminal.shown[0]).toMatch(/^analyst: .*\*\*Answer:\*\* assumed — auto/);
    expect(s.note(TICKET, 'analyst')).toMatch(/— leaving auto: keep\. "fine"\n/);
    expect(s.note(TICKET, 'architect')).toContain('**Answer:** B. "nested please" (owner, ');
  });

  it('run: with no assumed answer, the leaving round asks nothing and only removes auto: true', async () => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, []);
    const terminal = new ScriptedTerminal([]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(terminal.shown).toEqual([]);
    expect(watched.flags).toMatchObject({ researcher: 'auto: true, autonomy: auto-until-architect', architect: 'autonomy: auto-until-architect' });
  });

  it('run: a changed answer sends the spec back with auto: true, and the next leaving round asks only the answers assumed since', async () => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, ['analyst', 'researcher', 'analyst']);
    const terminal = new ScriptedTerminal([
      { key: 'change', words: 'nested' },
      { key: 'keep', words: 'fine' },
      { key: 'keep', words: 'still fine' },
    ]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(watched.answering.slice(0, 5)).toEqual(['analyst true', 'researcher true', 'analyst true', 'researcher true', 'architect false']);
    expect(terminal.shown).toHaveLength(3);
    expect(terminal.shown[2]).toMatch(/^analyst: .*\*\*Answer:\*\* assumed — auto/);
    expect(s.note(TICKET, 'analyst')).toMatch(/### Q2 — Which layout\?\n\n\*\*Answer:\*\* assumed — auto[^\n]*\n[^\n]*leaving auto: keep\. "still fine"/);
  });

  it('run: a suspended run resumes under the policy of the front matter', async () => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, []);
    stopsOnceAt(s, 'researcher');

    const suspended = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT]);
    const resumed = await s.cli(['resume', 'ZZ-1']);

    expect(suspended.code).toBe(EXIT.suspended);
    expect(resumed.code).toBe(EXIT.done);
    expect(watched.answering).toEqual(['analyst true', 'researcher true', 'architect false', 'developer false', 'qa false']);
  });

  it.each([[UNTIL_ARCHITECT], [['--auto']]])('run: a session noauto before the architect keeps a run started under %j at noauto', async (flags) => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, []);
    stopsOnceAt(s, 'researcher');
    await s.cli(['start', 'ZZ-1', ...flags]);
    withoutAutoLine(s);

    const resumed = await s.cli(['resume', 'ZZ-1']);

    expect(resumed.code).toBe(EXIT.done);
    expect(watched.answering).toEqual(['analyst true', 'researcher false', 'architect false', 'developer false', 'qa false']);
    expect(watched.flags).toMatchObject({ researcher: '', architect: '' });
  });

  it.each([[['--auto']], [['--autonomy', 'auto']]])('run: resume %j overrides the autonomy: line of the front matter, and its first write drops the line', async (flags) => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, []);
    stopsOnceAt(s, 'researcher');
    await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT]);

    const resumed = await s.cli(['resume', 'ZZ-1', ...flags]);

    expect(resumed.err[0]).toBe('ZZ-1: suspended at final-review: final review: waiting on the owner');
    expect(watched.answering.slice(0, 3)).toEqual(['analyst true', 'researcher true', 'architect true']);
    expect(watched.flags).toMatchObject({ researcher: 'auto: true', architect: 'auto: true' });
  });

  it.each([
    { start: [], resume: ['--autonomy', 'auto'], answering: ['analyst false', 'researcher true'] },
    { start: ['--auto'], resume: ['--autonomy', 'noauto'], answering: ['analyst true', 'researcher false'] },
  ])('run: resume $resume after a start under $start acts as the flag of the same name', async ({ start, resume, answering }) => {
    const s = scene();
    await opened(s);
    const watched = askingOnce(s, []);
    stopsOnceAt(s, 'researcher');
    await s.cli(['start', 'ZZ-1', ...start]);

    await s.cli(['resume', 'ZZ-1', ...resume]);

    expect(watched.answering.slice(0, 2)).toEqual(answering);
  });

  it('run: an unknown answer policy is refused with the list of names, and nothing starts', async () => {
    const s = scene();
    await opened(s);

    const refused = await s.cli(['start', 'ZZ-1', '--autonomy', 'nearly-auto']);

    expect(refused.code).toBe(EXIT.failed);
    expect(refused.err).toEqual(['ZZ-1: nearly-auto is no answer policy of spec-flow: use one of auto, noauto, auto-until-architect']);
    expect(s.launches).toEqual([]);
  });

  it('run: a question spec runs the leaving round before close, so the owner sees each assumed answer and the close sees no auto: true', async () => {
    const s = scene();
    await opened(s);
    askingOnce(s, ['analyst']);
    const atClose = answersTheQuestion(s);
    const terminal = new ScriptedTerminal([{ key: 'keep', words: 'fine' }]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(terminal.shown).toHaveLength(1);
    expect(terminal.shown[0]).toMatch(/^analyst: .*\*\*Answer:\*\* assumed — auto/);
    expect(atClose).toEqual(['autonomy: auto-until-architect']);
  });

  it('run: the leaving round before close of a question spec accepts no final review, as the policy has none', async () => {
    const s = scene();
    await opened(s);
    askingOnce(s, ['analyst']);
    answersTheQuestion(s);
    const terminal = new ScriptedTerminal([{ key: 'keep', words: 'fine' }]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(s.note(TICKET, 'analyst')).not.toContain('final review accepted');
  });

  it('run: after the leaving round before close of a question spec, the owner answers the hand-off question of the close', async () => {
    const s = scene();
    await opened(s);
    askingOnce(s, ['analyst']);
    answersTheQuestion(s);
    const answering = s.script;
    let handedOff = false;
    s.script = async (act: ToolAct) => {
      if (act.step.role !== 'close' || handedOff) return answering?.(act);
      handedOff = true;
      return { ...ENDED, contextLimit: { kind: 'hand-off', name: 'close', written: false, next: 'ask' } };
    };
    const terminal = new ScriptedTerminal([
      { key: 'keep', words: 'fine' },
      { key: 'fresh', words: '' },
    ]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(terminal.shown[1]).toContain('close reached the context limit and wrote no hand-off.');
  });

  it('run: a hand-off at the architect under the policy asks the owner for a fresh session or the same one', async () => {
    const s = scene();
    await opened(s);
    let handedOff = false;
    s.script = async (act: ToolAct) => {
      if (act.step.noteActor !== 'architect' || act.step.role !== 'actor' || act.step.step !== 'work' || handedOff) return undefined;
      handedOff = true;
      return { ...ENDED, contextLimit: { kind: 'hand-off', name: 'architect', written: false, next: 'ask' } };
    };
    const terminal = new ScriptedTerminal([{ key: 'fresh', words: '' }]);

    const started = await s.cli(['start', 'ZZ-1', ...UNTIL_ARCHITECT], { terminal });

    expect(started.code).toBe(EXIT.done);
    expect(terminal.shown).toEqual([expect.stringContaining('architect reached the context limit and wrote no hand-off.')]);
  });

  it.each([[UNTIL_ARCHITECT], [['--noauto']]])('run: under %j, a policy with no final review, the final_review tool refuses qa', async (flags) => {
    const s = scene();
    await opened(s);
    const replies: string[] = [];
    s.script = async (act: ToolAct) => {
      if (act.step.noteActor !== 'qa' || act.step.role !== 'actor' || act.step.step === 'work') return undefined;
      replies.push(await act.call('final_review', { body: '- qa green' }));
      return undefined;
    };

    const started = await s.cli(['start', 'ZZ-1', ...flags]);

    expect(started.code).toBe(EXIT.done);
    expect(replies).toEqual([FINAL_REVIEW_REFUSED]);
  });

  it.each([
    { flags: ['--auto'], reply: "not stopped: with auto the push goes on the final review's list. Do not push, and go on.", first: 'ZZ-1: suspended at final-review: final review: waiting on the owner' },
    { flags: ['--noauto'], reply: 'stopped: public-push. End your step now.', first: 'ZZ-1: suspended at public-push: git push origin ZZ-1' },
    { flags: UNTIL_ARCHITECT, reply: 'stopped: public-push. End your step now.', first: 'ZZ-1: suspended at public-push: git push origin ZZ-1' },
  ])('run: a public-push stop under $flags answers "$reply"', async ({ flags, reply, first }) => {
    const s = scene();
    await opened(s);
    const replies: string[] = [];
    let stopped = false;
    s.script = analystWork(async (act) => {
      if (stopped) return undefined;
      stopped = true;
      replies.push(await act.call('stop', { name: 'public-push', line: 'git push origin ZZ-1' }));
      return undefined;
    });

    const started = await s.cli(['start', 'ZZ-1', ...flags]);

    expect(replies).toEqual([reply]);
    expect(started.err[0]).toBe(first);
  });

  it('run: under auto, a question goes to the owner while the live ask round of a reopened stop is open', async () => {
    const s = scene();
    await opened(s);
    let entries = 0;
    s.script = analystWork(async (act) => {
      entries += 1;
      if (entries === 1) {
        await act.call('stop', { name: 'reopened', line: 'Q1 needs the owner again' });
        return ENDED;
      }
      if (entries > 2) return undefined;
      await act.call('set_section', { section: 'Clarify', body: '### Q1 — Which layout?\n\n**Answer:** —\n' });
      await act.call('ask_owner', LAYOUT);
      return undefined;
    });
    await s.cli(['start', 'ZZ-1', '--auto']);

    await s.cli(['resume', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'B', words: 'nested please' }]) });

    expect(s.note(TICKET, 'analyst')).toContain('**Answer:** B. "nested please" (owner, ');
  });

  it('run: a noauto run resumed under the policy writes auto: true before it asks the open questions again', async () => {
    const s = scene();
    await opened(s);
    let asked = false;
    s.script = analystWork(async (act) => {
      if (asked) return undefined;
      asked = true;
      await asksTwo(act);
      return undefined;
    });
    await s.cli(['start', 'ZZ-1']);

    const resumed = await s.cli(['resume', 'ZZ-1', ...UNTIL_ARCHITECT]);

    expect(resumed.err[0]).toBe('ZZ-1: suspended at clarify: Q2');
    expect(flagLines(s)).toBe('auto: true, autonomy: auto-until-architect');
    expect(s.note(TICKET, 'analyst')).toMatch(/### Q1 — Which layout\?\n\n\*\*Answer:\*\* assumed — auto/);
  });
});
