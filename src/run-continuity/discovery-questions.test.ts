import { afterEach, describe, expect, it } from 'vitest';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { cleanScenes, count, opened, scene, TICKET } from './join-scene.fixture.ts';
import type { ToolAct, ToolScript } from './tool-launch.fixture.ts';
import type { VaultScene } from './vault-scene.fixture.ts';

afterEach(cleanScenes);

const ENDED = { kind: 'ended', sessionId: '', text: '' } as const;

const CLOSED = {
  ownerText: 'Jaki format?',
  options: [
    { key: 'A', label: 'PDF', ownerLabel: 'PDF' },
    { key: 'B', label: 'CSV', ownerLabel: 'CSV' },
  ],
  recommended: 'A',
};

function discovery(id: string, kind?: string): Record<string, unknown> {
  return { id, ownerText: 'Dla kogo jest raport?', ...(kind === undefined ? {} : { kind }) };
}

function closed(id: string, kind?: string): Record<string, unknown> {
  return { id, ...CLOSED, ...(kind === undefined ? {} : { kind }) };
}

function blocks(...ids: string[]): string {
  return ids.map((id) => `### ${id} — Who reads the report?\n\n**Answer:** —\n`).join('\n');
}

function workOf(actor: string, script: ToolScript): ToolScript {
  return async (act) => (act.step.noteActor === actor && act.step.role === 'actor' && act.step.step === 'work' ? script(act) : undefined);
}

function once(script: ToolScript): ToolScript {
  let done = false;
  return async (act) => {
    if (done) return undefined;
    done = true;
    return script(act);
  };
}

function analystNote(s: VaultScene): string {
  return s.note(TICKET, 'analyst');
}

describe('discovery questions', { timeout: PROCESS_TEST_MS }, () => {
  it('ask_owner refuses recommended on a discovery question', async () => {
    const s = scene();
    await opened(s);
    const replies: string[] = [];
    const notes: string[] = [];
    s.script = workOf(
      'analyst',
      once(async (act: ToolAct) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D1', 'Q1') });
        notes.push(analystNote(s));
        replies.push(await act.call('ask_owner', { questions: [{ ...discovery('D1'), recommended: 'a' }] }));
        replies.push(await act.call('ask_owner', { questions: [{ ...closed('Q1'), recommended: undefined }] }));
        notes.push(analystNote(s));
        return undefined;
      }),
    );

    await s.cli(['start', 'ZZ-1']);

    expect(replies[0]).toMatch(/^refused: D1 has no options, so it names no recommended/);
    expect(replies[1]).toMatch(/^refused: Q1 has options and no recommended/);
    expect(notes[1]).toBe(notes[0]);
  });

  it("ask_owner refuses a discovery question outside the analyst's work", async () => {
    const s = scene();
    await opened(s);
    const replies: Record<string, string> = {};
    const notes: Record<string, string[]> = { analyst: [], researcher: [] };
    const asks = async (act: ToolAct, actor: string): Promise<void> => {
      notes[actor]?.push(s.note(TICKET, actor));
      replies[actor] = await act.call('ask_owner', { questions: [discovery('D1')] });
      notes[actor]?.push(s.note(TICKET, actor));
    };
    const researcher = workOf(
      'researcher',
      once(async (act) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D1') });
        await asks(act, 'researcher');
        return undefined;
      }),
    );
    const analyst = workOf(
      'analyst',
      once(async (act) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D1') });
        await act.call('note_log', { line: 'work written' });
        await asks(act, 'analyst');
        return ENDED;
      }),
    );
    s.script = async (act) => (await analyst(act)) ?? researcher(act);

    await s.cli(['start', 'ZZ-1']);

    expect(replies.researcher).toBe('refused: D1 has no options. Only the analyst asks a discovery question, and only before it logs work written. Give each question its options and recommended');
    expect(replies.analyst).toBe(replies.researcher);
    expect(notes.researcher?.[1]).toBe(notes.researcher?.[0]);
    expect(notes.analyst?.[1]).toBe(notes.analyst?.[0]);
  });

  it('ask_owner refuses the eleventh discovery question', async () => {
    const s = scene();
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    await record.openNote('analyst', 'hard', 'Analyst — why');
    for (let mark = 1; mark <= 10; mark += 1) await record.noteLog('analyst', `discovery answered: D${mark}`);
    const replies: string[] = [];
    s.script = workOf(
      'analyst',
      once(async (act) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D11') });
        replies.push(await act.call('ask_owner', { questions: [discovery('D11')] }));
        return undefined;
      }),
    );

    await s.cli(['start', 'ZZ-1']);

    expect(replies[0]).toBe(
      'refused: 10 discovery questions of this spec have answers, and this call asks 1 more, over the limit of 10. Write ## Work now, and put the gaps into ## Clarify as closed questions',
    );
    expect(analystNote(s)).toMatch(/### D11 — Who reads the report\?\n\n\*\*Answer:\*\* —/);
  });

  it('a discovery answer logs its own line and keeps the live round open', async () => {
    const s = scene();
    await opened(s);
    let entries = 0;
    const replies: string[] = [];
    const notes: string[] = [];
    s.script = workOf('analyst', async (act) => {
      entries += 1;
      if (entries === 1) {
        await act.call('stop', { name: 'reopened', line: 'Q1 needs the owner again' });
        return ENDED;
      }
      if (entries > 2) return undefined;
      await act.call('set_section', { section: 'Clarify', body: blocks('D1', 'Q1') });
      replies.push(await act.call('ask_owner', { questions: [discovery('D1')] }));
      notes.push(analystNote(s));
      replies.push(await act.call('ask_owner', { questions: [closed('Q1', 'design')] }));
      return undefined;
    });
    await s.cli(['start', 'ZZ-1', '--auto']);

    await s.cli(['resume', 'ZZ-1'], {
      terminal: new ScriptedTerminal([
        { key: 'other', words: 'PDF for the accountant' },
        { key: 'B', words: 'CSV please' },
      ]),
    });

    expect(replies[0]).toBe(JSON.stringify([{ id: 'D1', key: 'other', words: 'PDF for the accountant' }]));
    expect(notes[0]).toMatch(/### D1 — Who reads the report\?\n\n\*\*Answer:\*\* other\. "PDF for the accountant" \(owner, [0-9-]+\)/);
    expect(notes[0]).toMatch(/\n- [0-9-]+ [0-9:]+ — discovery answered: D1\n/);
    expect(count(notes[0] ?? '', '— clarify answered')).toBe(0);
    expect(analystNote(s)).toContain('**Answer:** B. "CSV please" (owner, ');
  });

  it('under auto a discovery question is refused unless the floor holds it', async () => {
    const s = scene();
    await opened(s);
    const replies: string[] = [];
    const notes: string[] = [];
    s.script = workOf(
      'analyst',
      once(async (act) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D1', 'D2', 'Q1') });
        notes.push(analystNote(s));
        replies.push(await act.call('ask_owner', { questions: [closed('Q1', 'naming'), discovery('D1', 'design')] }));
        notes.push(analystNote(s));
        replies.push(await act.call('ask_owner', { questions: [discovery('D2')] }));
        notes.push(analystNote(s));
        return undefined;
      }),
    );

    await s.cli(['start', 'ZZ-1', '--auto'], { terminal: new ScriptedTerminal([{ key: 'other', words: 'the accountant' }]) });

    expect(replies[0]).toBe("refused: under the run's answer policy an agent would answer D1, and a discovery question takes the owner's words. Write your assumption in ## Work instead");
    expect(notes[1]).toBe(notes[0]);
    expect(replies[1]).toBe(JSON.stringify([{ id: 'D2', key: 'other', words: 'the accountant' }]));
    expect(notes[2]).toContain('### D2 — Who reads the report?\n\n**Answer:** other. "the accountant" (owner, ');
  });

  it('a row with a discovery question resumes', async () => {
    const s = scene();
    await opened(s);
    s.script = workOf(
      'analyst',
      once(async (act) => {
        await act.call('set_section', { section: 'Clarify', body: blocks('D3') });
        await act.call('ask_owner', { questions: [discovery('D3')] });
        return undefined;
      }),
    );
    const started = await s.cli(['start', 'ZZ-1']);

    const resumed = await s.cli(['resume', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'other', words: 'every month' }]) });

    expect(started.err[0]).toBe('ZZ-1: suspended at clarify: D3');
    expect(resumed.err.join('\n')).not.toContain('clarify: D3');
    expect(analystNote(s)).toContain('### D3 — Who reads the report?\n\n**Answer:** other. "every month" (owner, ');
    expect(count(analystNote(s), '— discovery answered: D3')).toBe(1);
  });
});
