import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Configuration } from 'markdownlint';
import { lint } from 'markdownlint/sync';
import { parse } from 'yaml';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { permissionGate } from '#adapters/coding-agent';
import { stalledSuspension, toolCallOf } from '#adapters/coding-agent';
import { EXIT } from '../cli.ts';
import { NOTES_LINT_FILE } from '#adapters/note-lint';
import { notePath } from '#processes/spec-flow/values';
import { bumpActor } from '#processes/spec-flow/io';
import { LOOP_LIMITS } from '#processes/spec-flow/values';
import { processWiring } from '#command-line/start-up';
import { processObjects } from '#command-line/start-up';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { hostStandIn } from '#adapters/terminal-panels/host-stand-in.fixture.ts';
import { SPEC_RUN_LAUNCHER } from '#adapters/terminal-panels';
import { localRunWiring } from '#command-line/start-up';
import { openRun } from '#processes/spec-flow/api';
import type { ToolAct } from './tool-launch.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { allNotes, CARD, cleanScenes, count, opened, scene, specPath, TICKET } from './join-scene.fixture.ts';
import { SecretRedactor } from '#lib/secret-redaction';

afterEach(cleanScenes);

describe('the join over a vault in a folder', { timeout: PROCESS_TEST_MS }, () => {
  it('run: new, start, status and board work end to end over a vault in a folder', async () => {
    const s = scene();
    const lines = await opened(s);
    expect(lines).toContain(`ticket folder: ${TICKET}`);
    expect(lines).toContain('next: spec-run start ZZ-1');
    expect(s.vaultText('Boards/Pipeline.md')).toMatch(new RegExp(`## Backlog\\n\\n- \\[ \\] ${CARD.replace(/[[\]|]/g, '\\$&')}`));

    const started = await s.cli(['start', 'ZZ-1']);
    expect(started.err).toEqual([]);
    expect(started).toMatchObject({ code: EXIT.done, out: ['ZZ-1: the run ended, the spec is closed'] });
    expect(readFileSync(specPath(s), 'utf8')).toMatch(/^step: done\nstatus: done$/m);
    expect(s.launches.map((step) => `${step.owner}:${step.step}`)).toEqual([
      'analyst:work',
      'analyst-critic:critique',
      'analyst:settle',
      'researcher:work',
      'researcher-critic:critique',
      'researcher:settle',
      'architect:work',
      'architect-critic:critique',
      'architect:settle',
      'developer:work',
      'developer-critic:critique',
      'developer:settle',
      'qa:work',
      'qa:feedback',
      'close:close',
      'postmortem:postmortem',
    ]);
    expect(allNotes(s)).not.toContain('foreign-line');

    const status = await s.cli(['status', 'ZZ-1']);
    expect(status.out[0]).toMatch(/^ZZ-1 success, actor postmortem, step postmortem \(run ZZ-1-/);
    const history = await s.cli(['status', 'ZZ-1', '--history']);
    expect(history.out).toContain('## analyst');
    expect(history.out.filter((line) => line.endsWith('— closed: closed'))).toHaveLength(1);

    const board = (await s.cli(['board', 'show'])).out.join('\n');
    expect(board).toContain(`## Done\n\n- [x] ${CARD}`);
    expect((await s.cli(['board', 'sync'])).code).toBe(EXIT.done);
    expect((await s.cli(['board', 'show'])).out.join('\n')).toBe(board);
  });

  it('run: a reopen writes work started once, and the reentry limit comes from loop-limits', async () => {
    const s = scene();
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    await record.openNote('architect', 'hard', 'Architect — how');
    await record.noteLog('architect', 'work written');
    await record.noteLog('architect', 'feedback written');
    const architect = () => s.note(TICKET, 'architect');

    expect(await bumpActor(record, 'architect', 'doing', 'final review: D2 is wrong')).toEqual({ kind: 'passed' });
    expect(count(architect(), '— work started')).toBe(1);
    expect(architect()).toContain('— work started: final review: D2 is wrong\n');

    await record.noteLog('architect', 'feedback written');
    await record.bump('architect', 'doing', 'a bump alone reopens nothing');
    expect(count(architect(), '— work started')).toBe(1);

    for (let entry = 2; entry <= LOOP_LIMITS.reentries; entry += 1) {
      expect(await bumpActor(record, 'architect', 'doing', `entry ${entry}`)).toEqual({ kind: 'passed' });
      await record.noteLog('architect', 'feedback written');
    }
    expect(count(architect(), '— work started')).toBe(LOOP_LIMITS.reentries);
    expect(await bumpActor(record, 'architect', 'doing', 'one more')).toMatchObject({ kind: 'limit', limit: 'reentries' });
    expect(count(architect(), '— work started')).toBe(LOOP_LIMITS.reentries);
    const spec = readFileSync(specPath(s), 'utf8');
    expect(spec).toMatch(/^status: blocked$/m);
    expect(spec.trimEnd().split('\n').at(-1)).toMatch(/— loop limit: architect reentries \(one more\)$/);
  });

  it("run: a line an actor logs through note_log is the run's own, and a line written past the run stops the next launch", async () => {
    const s = scene();
    await opened(s);
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work') return undefined;
      expect(await act.call('note_log', { line: 'work written' })).toBe('ok');
      return { kind: 'ended', sessionId: '', text: '' };
    };
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.done);
    expect(s.launches[1]?.owner).toBe('analyst-critic');
    expect(allNotes(s)).not.toContain('foreign-line');

    const other = scene();
    await opened(other);
    other.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work') return undefined;
      const record = await other.parts().record('ZZ-1');
      await record.noteLog('analyst', 'work written');
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const stopped = await other.cli(['start', 'ZZ-1']);
    expect(stopped.code).toBe(EXIT.suspended);
    expect(stopped.err[0]).toBe('ZZ-1: suspended at foreign-line: 1 line(s): analyst: work written');
    expect(other.launches.map((step) => step.owner)).toEqual(['analyst']);
  });

  it("run: clarify answered by the owner in the terminal is the run's own line", async () => {
    const s = scene();
    await opened(s);
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work') return undefined;
      await act.call('set_section', { section: 'Clarify', body: '### Q1 — Which format?\n\n**Answer:** —\n' });
      const reply = await act.call('ask_owner', {
        questions: [{ id: 'Q1', ownerText: 'Jaki format?', options: [{ key: 'A', label: 'ISO 8601', ownerLabel: 'ISO 8601' }, { key: 'B', label: 'local', ownerLabel: 'lokalny' }], recommended: 'A' }],
      });
      expect(JSON.parse(reply)).toEqual([{ id: 'Q1', key: 'A', words: 'ISO please' }]);
      await act.call('note_log', { line: 'work written' });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'A', words: 'ISO please' }]) });
    expect(started.code).toBe(EXIT.done);
    const analyst = s.note(TICKET, 'analyst');
    expect(analyst).toContain('**Answer:** A. "ISO please" (owner, ');
    expect(analyst).toMatch(/— clarify answered\n/);
    expect(allNotes(s)).not.toContain('foreign-line');
  });

  it('run: ask_owner over a Clarify from before the note lint records the answer', async () => {
    const s = scene();
    await opened(s);
    const analystPath = join(s.vault, notePath(TICKET, 'analyst'));
    writeFileSync(
      analystPath,
      [
        '---\nticket: ZZ-1\nactor: analyst\ncritic: hard\n---',
        '# Analyst — why',
        '',
        '## Work',
        '',
        '* the date of <ID>',
        '* in the terminal',
        '',
        '## Clarify',
        '',
        '#### Q1 — Which format for <ID>?',
        '',
        '**Answer:** —',
        '',
        '## Critique',
        '',
        '## Feedback',
        '',
        '## Log',
        '- 2026-12-01 10:00 — opened',
        '',
      ].join('\n'),
    );
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work') return undefined;
      const reply = await act.call('ask_owner', {
        questions: [{ id: 'Q1', ownerText: 'Jaki format?', options: [{ key: 'A', label: 'ISO 8601', ownerLabel: 'ISO 8601' }, { key: 'B', label: 'local', ownerLabel: 'lokalny' }], recommended: 'A' }],
      });
      expect(JSON.parse(reply)).toEqual([{ id: 'Q1', key: 'A', words: 'ISO please' }]);
      await act.call('note_log', { line: 'work written' });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'A', words: 'ISO please' }]) });
    expect(started.err).toEqual([]);
    const analyst = s.note(TICKET, 'analyst');
    expect(analyst).toContain('#### Q1 — Which format for <ID>?\n\n**Answer:** A. "ISO please" (owner, ');
    expect(analyst).toMatch(/— clarify answered\n/);
  });

  it('board init: on a terminal asks the hook round once and writes the answers, without one prints the notice', async () => {
    const s = scene();
    const hook = join(s.repo, 'docs', 'specs', 'README.md');
    rmSync(hook);
    writeFileSync(join(s.repo, 'Justfile'), 'test *ARGS:\n    uv run pytest {{ ARGS }}\n');

    const plain = await s.cli(['board', 'init']);
    const asked = readFileSync(hook, 'utf8');
    const filled = await s.cli(['board', 'init'], {
      terminal: new ScriptedTerminal([
        { key: 'accept', words: '' },
        { key: 'other', words: '`AGENTS.md`' },
        { key: 'other', words: 'this computer' },
        { key: 'other', words: 'the hooks of the machine' },
      ]),
    });

    expect({ plain: plain.out.join('\n'), asked: count(asked, '<ask the owner: '), filled: filled.out, hook: readFileSync(hook, 'utf8') }).toEqual({
      plain: expect.stringContaining(`the project hook ${hook} still asks the owner in 7 lines. spec-run new, start and resume ask them on a terminal, and refuse without one:`),
      asked: 7,
      filled: ['the board has no cards yet; left as it is', `project hook filled: ${hook}, 7 lines`],
      hook: expect.stringContaining(
        [
          '- **Plans:** none',
          '- **Decision record:** none',
          '- **Guardrails:** `AGENTS.md`',
          '- **Verification:** `just test`',
          '- **Gate places:** this computer',
          '- **Commit:** the hooks of the machine',
          '- **Contract regeneration:** none',
        ].join('\n'),
      ),
    });
  });

  it('new: a hook that asks the owner opens nothing without a terminal, and asks first on one', async () => {
    const s = scene();
    const hook = join(s.repo, 'docs', 'specs', 'README.md');
    writeFileSync(hook, `${readFileSync(hook, 'utf8')}- **Verification:** <ask the owner: the command that says a change is good>\n`);
    await s.cli(['board', 'init']);
    const writesBefore = s.vaultWrites.length;

    const refused = await s.cli(['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date']);
    const opened = { specs: readdirSync(join(s.repo, 'docs', 'specs')), tickets: readdirSync(s.vault).includes('Tickets'), writes: s.vaultWrites.slice(writesBefore) };
    const made = await s.cli(['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date'], { terminal: new ScriptedTerminal([{ key: 'accept', words: '' }, { key: 'other', words: '`npm test`' }]) });

    expect({ refused, opened, made: made.code, hook: readFileSync(hook, 'utf8'), spec: readFileSync(specPath(s), 'utf8').length > 0 }).toEqual({
      refused: { code: EXIT.failed, out: [], err: [`no spec opened: the project hook ${hook} still asks the owner in 1 lines. Run spec-run board init on a terminal to fill them`] },
      opened: { specs: ['README.md'], tickets: false, writes: [] },
      made: EXIT.done,
      hook: expect.stringContaining('- **Verification:** `npm test`\n'),
      spec: true,
    });
  });

  it('new: a repository with no board and no hook gets both before the spec opens', async () => {
    const s = scene();
    const hook = join(s.repo, 'docs', 'specs', 'README.md');
    rmSync(hook);
    writeFileSync(join(s.repo, 'Justfile'), 'test *ARGS:\n    uv run pytest {{ ARGS }}\n');
    const answers = [
      { key: 'accept', words: '' },
      { key: 'other', words: '`AGENTS.md`' },
      { key: 'other', words: 'this computer' },
      { key: 'other', words: 'the hooks of the machine' },
    ];

    const first = await s.cli(['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date'], { terminal: new ScriptedTerminal(answers) });
    const second = await s.cli(['new', '--no-start', 'ZZ-2', 'Print', 'the', 'time'], { terminal: new ScriptedTerminal([]) });
    const board = join(s.vault, 'Boards', 'Pipeline.md');

    expect({ first: first.out.slice(0, 3), firstErr: first.err, second: second.out[0]?.split('\n')[0], secondErr: second.err, board: existsSync(board) ? readFileSync(board, 'utf8') : '', spec: existsSync(specPath(s)) }).toEqual({
      first: ['board scaffolded in vault Manager', `project hook written: ${hook}, with the ID prefix RE from the repository's name.`, `project hook filled: ${hook}, 7 lines`],
      firstErr: [],
      second: `spec: ${join(s.repo, 'docs', 'specs', 'ZZ-2-print-the-time.md')}`,
      secondErr: [],
      board: expect.stringMatching(/## Backlog\n\n- \[ \] \[\[Tickets\/ZZ-2-print-the-time\/_index\|ZZ-2 · Print the time\]\]\n\n- \[ \] \[\[Tickets\/ZZ-1-print-the-date\/_index\|ZZ-1 · Print the date\]\]/),
      spec: true,
    });
  });

  it('start: a vault with no board gets one before the claim, and a board that exists stays as it is', async () => {
    const s = scene();
    await opened(s);
    const board = join(s.vault, 'Boards', 'Pipeline.md');
    writeFileSync(board, `${readFileSync(board, 'utf8')}\n- [ ] [[Tickets/AG-8-other/_index|AG-8 · other repository]]\n`);
    const kept = readFileSync(board, 'utf8');

    const resumed = await s.cli(['resume', 'ZZ-1']);
    const keptAfter = readFileSync(board, 'utf8');
    rmSync(board);
    const started = await s.cli(['start', 'ZZ-1']);

    expect({ resumed: resumed.out, kept: keptAfter, started: started.out[0], code: started.code, launched: s.launches.length > 0 }).toEqual({
      resumed: [],
      kept,
      started: 'board scaffolded in vault Manager',
      code: EXIT.done,
      launched: true,
    });
  });

  it('start: a hook that asks the owner refuses in one line without a terminal, and asks before the claim on one', async () => {
    const s = scene();
    await opened(s);
    const hook = join(s.repo, 'docs', 'specs', 'README.md');
    writeFileSync(hook, `${readFileSync(hook, 'utf8')}- **Verification:** <ask the owner: the command that says a change is good>\n`);
    const asks = `the project hook ${hook} still asks the owner in 1 lines. Run spec-run board init on a terminal to fill them`;

    const refused = await s.cli(['start', 'ZZ-1']);
    const notResumed = await s.cli(['resume', 'ZZ-1']);
    const launchesBefore = s.launches.length;
    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'accept', words: '' }, { key: 'other', words: '`npm test`' }]) });

    expect({ refused, notResumed: notResumed.err, launchesBefore, started: started.code, hook: readFileSync(hook, 'utf8') }).toEqual({
      refused: { code: EXIT.failed, out: [], err: [`ZZ-1: not started: ${asks}`] },
      notResumed: [`ZZ-1: not resumed: ${asks}`],
      launchesBefore: 0,
      started: EXIT.done,
      hook: expect.stringContaining('- **Verification:** `npm test`\n'),
    });
  });

  it('start: a round that leaves a line asking says how many lines it filled, and the start refuses with the lines left', async () => {
    const s = scene();
    await opened(s);
    const hook = join(s.repo, 'docs', 'specs', 'README.md');
    writeFileSync(hook, `${readFileSync(hook, 'utf8')}- **Verification:** <ask the owner: the command that says a change is good>\n- **Commit:** <ask the owner: where the hooks are>\n`);

    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'accept', words: '' }, { key: 'other', words: '`npm test`' }, { key: 'other', words: '' }]) });

    const status = await s.cli(['status', 'ZZ-1']);

    expect({ started, launches: s.launches, status: status.out }).toEqual({
      started: {
        code: EXIT.failed,
        out: [`project hook filled: ${hook}, 1 lines, and 1 lines still ask the owner`],
        err: [`ZZ-1: not started: the project hook ${hook} still asks the owner in 1 lines. Run the same command again on a terminal to answer them`],
      },
      launches: [],
      status: ['ZZ-1: no run'],
    });
  });

  it("start: the round fills the hook of the spec's own worktree, and the start goes on", async () => {
    const s = scene();
    await opened(s, '--worktree');
    const worktreeHook = join(s.root, 'repo-ZZ-1', 'docs', 'specs', 'README.md');
    const mainHook = readFileSync(join(s.repo, 'docs', 'specs', 'README.md'), 'utf8');
    writeFileSync(worktreeHook, `${readFileSync(worktreeHook, 'utf8')}- **Verification:** <ask the owner: the command that says a change is good>\n`);

    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'accept', words: '' }, { key: 'other', words: '`npm test`' }]) });

    expect({ filled: started.out[0], refused: started.err.filter((line) => line.includes('not started')), launched: s.launches.length > 0, main: readFileSync(join(s.repo, 'docs', 'specs', 'README.md'), 'utf8') }).toEqual({
      filled: `project hook filled: ${worktreeHook}, 1 lines`,
      refused: [],
      launched: true,
      main: mainHook,
    });
  });

  it("start: a missing hook is written into the spec's own worktree, and the main checkout keeps its hook", async () => {
    const s = scene();
    await opened(s, '--worktree');
    const worktreeHook = join(s.root, 'repo-ZZ-1', 'docs', 'specs', 'README.md');
    const mainHook = readFileSync(join(s.repo, 'docs', 'specs', 'README.md'), 'utf8');
    rmSync(worktreeHook);

    const started = await s.cli(['start', 'ZZ-1']);

    expect({ out: started.out.map((line) => line.slice(0, line.indexOf(','))), written: existsSync(worktreeHook), launches: s.launches.length, main: readFileSync(join(s.repo, 'docs', 'specs', 'README.md'), 'utf8') }).toEqual({
      out: [`project hook written: ${worktreeHook}`],
      written: true,
      launches: 0,
      main: mainHook,
    });
  });

  it("run: a run line whose detail holds a literal backslash before n stays one line and the run's own", async () => {
    const s = scene();
    await opened(s);
    let stalled = false;
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work' || stalled) return undefined;
      stalled = true;
      const command = "printf 'a\\n\\tb'";
      const gate = permissionGate({ run: act.run, role: 'actor', owner: 'analyst', noteActor: 'analyst', sessionId: () => 's-1' });
      expect((await gate('Bash', { command }, { signal: new AbortController().signal, toolUseID: 't-1', requestId: 'r-1' }))?.behavior).toBe('allow');
      const call = toolCallOf({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test\nnpm run lint' } }] } }, act.run.redactor);
      await act.run.suspend('analyst', stalledSuspension(call ?? ''));
      return { kind: 'suspended', sessionId: 's-1', suspension: { stop: 'stalled', detail: call ?? '' }, text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1'], { terminal: new ScriptedTerminal([]) });
    expect(started.code).toBe(EXIT.suspended);
    const analyst = s.note(TICKET, 'analyst');
    const logLines = analyst.slice(analyst.indexOf('## Log')).split('\n').slice(1).filter((line) => line !== '');
    expect(logLines.every((line) => /^- [0-9-]+ [0-9:]+ — /.test(line))).toBe(true);
    expect(analyst).not.toMatch(/\\[nt]/);
    expect(logLines.filter((line) => line.includes('run suspended: stalled: Bash:'))).toHaveLength(1);
    const resumed = await s.cli(['resume', 'ZZ-1']);
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(allNotes(s)).not.toContain('foreign-line');
  });

  it('run: SPEC_RUN_STALL_MINUTES, SPEC_RUN_TASK_MINUTES and SPEC_RUN_PERMISSION_MINUTES reach the run control, with 15, 60 and 10 by default', async () => {
    const s = scene();
    await opened(s);
    const objects = processObjects();
    const wired = (env: NodeJS.ProcessEnv) => processWiring({ objects, redactor: new SecretRedactor(), parts: s.parts(), home: s.home, env: { ...s.env, ...env }, cwd: s.repo, print: () => {} });
    const plain = await wired({});
    expect([plain.stallMinutes, plain.taskMinutes, plain.permissionMinutes]).toEqual([15, 60, 10]);
    plain.stores.close();
    const set = await wired({ SPEC_RUN_STALL_MINUTES: '1', SPEC_RUN_TASK_MINUTES: '3', SPEC_RUN_PERMISSION_MINUTES: '2' });
    const opening = await openRun(localRunWiring(set), { specId: 'ZZ-1', kind: 'start' });
    expect(opening.kind).toBe('opened');
    if (opening.kind === 'opened') {
      const { control } = opening.run;
      expect([control.machine.stallMinutes, control.machine.taskMinutes, control.promptQueue.permissionMinutes]).toEqual([1, 3, 2]);
      opening.run.release();
    }
    set.stores.close();
  });

  it('progress: a run prints one line per event and writes it to the progress log of its ID', async () => {
    const s = scene();
    await opened(s);
    const started = await s.cli(['start', 'ZZ-1']);
    expect(started.code).toBe(EXIT.done);
    const log = readFileSync(join(s.home, '.local', 'state', 'spec-run', 'ZZ-1.progress.log'), 'utf8').trim().split('\n');
    expect(log.some((line) => / analyst work: started: session /.test(line))).toBe(true);
    expect(log.some((line) => / analyst work: log: work written$/.test(line))).toBe(true);
    expect(s.printed).toEqual(log);
  });

  it('note lint: every note of a run passes the notes rules, the ticket index and the post-mortem file too', async () => {
    const s = scene();
    await opened(s);
    const entry = (title: string) => `## 2026-12-05 — ZZ-1, ${title}\n\n### What worked\n\n- the run\n`;
    s.script = async (act: ToolAct) => (act.step.role === 'postmortem' ? { kind: 'ended', sessionId: '', text: entry('first') } : undefined);
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.done);
    await (await s.parts().record('ZZ-1')).appendPostmortem(entry('second'));
    const folder = join(s.vault, TICKET);
    const notes = Object.fromEntries(readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => [name, readFileSync(join(folder, name), 'utf8')]));
    expect(Object.keys(notes)).toEqual(expect.arrayContaining(['_index.md', 'postmortem.md', '01-analyst.md']));
    const config = parse(readFileSync(NOTES_LINT_FILE, 'utf8')) as Configuration;
    const faults = Object.entries(lint({ strings: notes, config })).flatMap(([name, found]) =>
      found.map((fault) => `${name}:${fault.lineNumber} ${fault.ruleNames[0]}`),
    );
    expect(faults).toEqual([]);
  });

  it('hosts: a run inside Rex opens one side block with the launcher, and inside Herdr labels each step', async () => {
    const s = scene();
    await opened(s);
    const stand = hostStandIn(['rex', 'hc', 'herdr-app']);
    try {
      Object.assign(s.env, { PATH: `${stand.folder}:${s.env.PATH}`, REX_BLOCK: 'b7', HC_TERMINAL_ID: 't7' });
      expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.done);
      const calls = stand.calls();
      const listing = 'rex --autostart=false block ls -s b7 --json';
      const rex = calls.filter((call) => call.startsWith('rex ') && call !== listing);
      expect(calls.filter((call) => call === listing)).toHaveLength(1);
      expect(rex[0]).toBe(`rex --autostart=false split -s b7 -b b7 --split=right --label spec-run-ZZ-1 --focus=false -- ${SPEC_RUN_LAUNCHER} watch ZZ-1 --until-end`);
      expect(rex.filter((call) => call.includes('--split=right'))).toHaveLength(1);
      const panels = rex.slice(1).map((call) => /--label spec-run-ZZ-1-(\S+) /.exec(call)?.[1]);
      expect([...new Set(panels)]).toEqual(['analyst', 'researcher', 'architect', 'developer', 'qa']);
      expect(rex.slice(1).every((call) => call.startsWith('rex --autostart=false split -s b7 -b spec-run-ZZ-1 --split=below ') && call.endsWith('--until-end'))).toBe(true);
      expect(calls).toContain('hc label t7 spec=ZZ-1 actor=analyst step=work');
      expect(calls).toContain('hc label t7 spec=ZZ-1 actor=qa step=work');
      expect(calls).toContain('herdr-app ls');
    } finally {
      rmSync(stand.folder, { recursive: true, force: true });
    }
  });

  it('progress: an index stale line during a run goes to its progress log, not to standard error', async () => {
    const s = scene();
    await opened(s);
    s.script = async (act: ToolAct) => {
      if (act.step.owner === 'analyst' && act.step.step === 'work') s.stale.write('index stale: the disk is full');
      return undefined;
    };
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.done);
    const log = readFileSync(join(s.home, '.local', 'state', 'spec-run', 'ZZ-1.progress.log'), 'utf8');
    expect(log).toMatch(/ analyst work: index stale: the disk is full\n/);
    s.stale.write('index stale: after the run');
    expect(s.printed.filter((line) => line.startsWith('stale outside a run:'))).toEqual(['stale outside a run: index stale: after the run']);
  });
});
