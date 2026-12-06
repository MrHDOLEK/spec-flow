import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT } from '../cli.ts';
import { ScriptedTerminal } from '../mastra/workflows/actor-script.fixture.ts';
import type { ToolAct } from './tool-launch.fixture.ts';
import { quietGit } from './vault-scene.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { CARD, cleanScenes, count, opened, scene, specPath, TICKET } from './join-scene.fixture.ts';

afterEach(cleanScenes);

describe('the join over a vault in a folder: close and post-mortem', { timeout: PROCESS_TEST_MS }, () => {
  it('run: close bumps done, moves the card, deletes the summary, the post-mortem appends its entry, then the run commits the spec and removes the worktree', async () => {
    const s = scene();
    const lines = await opened(s, '--worktree');
    const worktree = join(s.root, 'repo-ZZ-1');
    expect(lines).toContain(`worktree: ${worktree}`);
    s.script = async (act: ToolAct) => {
      if (act.step.role !== 'close') return undefined;
      quietGit(worktree, ['add', '-A']);
      quietGit(worktree, ['commit', '-q', '-m', 'close ZZ-1']);
      return { kind: 'ended', sessionId: '', text: 'closed' };
    };
    const closing = await s.cli(['start', 'ZZ-1'], { cwd: worktree });
    expect(closing.err).toEqual([]);
    expect(closing.code).toBe(EXIT.done);

    const closedAt = s.vaultWrites.lastIndexOf(`delete ${TICKET}/summary.md`) - 3;
    expect(s.vaultWrites.slice(closedAt)).toEqual([
      `create ${TICKET}/_index.md`,
      `create ${TICKET}/summary.md`,
      'create Boards/Pipeline.md',
      `delete ${TICKET}/summary.md`,
      `create ${TICKET}/postmortem.md`,
      `append ${TICKET}/postmortem.md`,
      `append ${TICKET}/05-qa.md`,
    ]);
    expect(s.vaultText(`${TICKET}/_index.md`)).toMatch(/^status: done$/m);
    expect(s.vaultText(`${TICKET}/_index.md`).trimEnd().split('\n').at(-1)).toMatch(/— closed: closed$/);
    expect(s.vaultText('Boards/Pipeline.md')).toContain(`## Done\n\n- [x] ${CARD}`);
    expect(existsSync(join(s.vault, TICKET, 'summary.md'))).toBe(false);
    expect(s.note(TICKET, 'qa').trimEnd().split('\n').at(-1)).toMatch(
      new RegExp(`— worktree removed: ${worktree.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, branch ZZ-1 stays$`),
    );
    expect(existsSync(worktree)).toBe(false);
    expect(quietGit(s.repo, ['log', '-1', '--format=%s', 'ZZ-1'])).toBe('docs(specs): close ZZ-1');
    expect(quietGit(s.repo, ['show', 'ZZ-1:docs/specs/ZZ-1-print-the-date.md'])).toMatch(/^step: done\nstatus: done$/m);
    expect(s.launches.at(-1)).toMatchObject({ role: 'postmortem', cwd: s.repo });
    expect(s.vaultText(`${TICKET}/postmortem.md`)).toBe('# ZZ-1 — post-mortems\n\n### Entry\n\nThe run went through.\n');
  });

  it('run: a dedicated worktree stays through a postmortem-actions stop, a resume from the main checkout asks the actions, and the worktree goes when the post-mortem ends', async () => {
    const s = scene();
    await opened(s, '--worktree');
    const worktree = join(s.root, 'repo-ZZ-1');
    const entry = ['## 2026-12-04 — ZZ-1, analyst → qa', '', '### Proposed actions', '- [ ] A1 — `AGENT.md`: "a line" — new'].join('\n');
    s.script = async (act: ToolAct) => {
      if (act.step.role === 'close') {
        quietGit(worktree, ['add', '-A']);
        quietGit(worktree, ['commit', '-q', '-m', 'close ZZ-1']);
        return { kind: 'ended', sessionId: '', text: 'closed' };
      }
      if (act.step.role !== 'postmortem') return undefined;
      if (act.step.resumeSession) return { kind: 'ended', sessionId: '', text: '- [x] A1 — written: AGENT.md' };
      await act.call('stop', { name: 'postmortem-actions', line: `1 actions proposed: ${TICKET}/postmortem.md`, entry });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1'], { cwd: worktree });
    expect(started.code).toBe(EXIT.suspended);
    expect(existsSync(worktree)).toBe(true);
    const waiting = await s.cli(['status', 'ZZ-1', '--history']);
    expect(waiting.err).toEqual([]);
    expect(waiting.out.filter((line) => line.endsWith('— closed: closed'))).toHaveLength(1);

    const terminal = new ScriptedTerminal([{ key: 'yes', words: 'go' }]);
    const resumed = await s.cli(['resume', 'ZZ-1'], { terminal });
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(terminal.shown).toEqual(['A1 — `AGENT.md`: "a line" — new']);
    expect(s.launches.at(-1)).toMatchObject({ role: 'postmortem', cwd: s.repo, resumeSession: expect.any(String) });
    expect(existsSync(worktree)).toBe(false);
    expect(s.note(TICKET, 'qa').trimEnd().split('\n').at(-1)).toMatch(/— worktree removed: .*repo-ZZ-1, branch ZZ-1 stays$/);
    expect(quietGit(s.repo, ['log', '-1', '--format=%s', 'ZZ-1'])).toBe('docs(specs): close ZZ-1');

    const history = await s.cli(['status', 'ZZ-1', '--history']);
    expect(history.err).toEqual([]);
    expect(history.out[0]).toMatch(/^ZZ-1 success, /);
    expect(history.out.filter((line) => line.endsWith('— closed: closed'))).toHaveLength(1);
  });

  it('run: with a dedicated worktree, the post-mortem runs in the main checkout, its agreed action stays uncommitted there, and the worktree goes', async () => {
    const s = scene();
    await opened(s, '--worktree');
    const worktree = join(s.root, 'repo-ZZ-1');
    const entry = ['## 2026-12-04 — ZZ-1, analyst → qa', '', '### Proposed actions', '- [ ] A1 — `AGENT.md`: "a line" — new'].join('\n');
    s.script = async (act: ToolAct) => {
      if (act.step.role === 'close') {
        quietGit(worktree, ['add', '-A']);
        quietGit(worktree, ['commit', '-q', '-m', 'close ZZ-1']);
        return { kind: 'ended', sessionId: '', text: 'closed' };
      }
      if (act.step.role !== 'postmortem') return undefined;
      if (act.step.resumeSession) {
        writeFileSync(join(act.step.cwd, 'AGENT.md'), '- a line\n');
        return { kind: 'ended', sessionId: '', text: '- [x] A1 — written: AGENT.md' };
      }
      await act.call('stop', { name: 'postmortem-actions', line: `1 actions proposed: ${TICKET}/postmortem.md`, entry });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    expect((await s.cli(['start', 'ZZ-1'], { cwd: worktree })).code).toBe(EXIT.suspended);
    expect(s.launches.at(-1)).toMatchObject({ role: 'postmortem', cwd: s.repo });
    const resumed = await s.cli(['resume', 'ZZ-1'], { cwd: worktree, terminal: new ScriptedTerminal([{ key: 'yes', words: 'go' }]) });
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(s.launches.at(-1)).toMatchObject({ role: 'postmortem', cwd: s.repo, resumeSession: expect.any(String) });
    expect(quietGit(s.repo, ['status', '--porcelain', '--', 'AGENT.md'])).toBe('?? AGENT.md');
    expect(existsSync(worktree)).toBe(false);
    expect(s.note(TICKET, 'qa').trimEnd().split('\n').at(-1)).toMatch(/— worktree removed: .*repo-ZZ-1, branch ZZ-1 stays$/);
  });

  it('run: a failed post-mortem leaves the closed spec as it is and keeps the worktree, and a resume from the main checkout runs it again and removes the worktree', async () => {
    const s = scene();
    await opened(s, '--worktree');
    const worktree = join(s.root, 'repo-ZZ-1');
    let failures = 0;
    s.script = async (act: ToolAct) => {
      if (act.step.role === 'close') {
        quietGit(worktree, ['add', '-A']);
        quietGit(worktree, ['commit', '-q', '-m', 'close ZZ-1']);
        return { kind: 'ended', sessionId: '', text: 'closed' };
      }
      if (act.step.role !== 'postmortem' || failures > 0) return undefined;
      failures += 1;
      return { kind: 'failed', sessionId: '', reason: 'the SDK refused' };
    };
    const started = await s.cli(['start', 'ZZ-1'], { cwd: worktree });
    expect(started.code).toBe(EXIT.failed);
    expect(started.err[0]).toBe('ZZ-1: the run failed: postmortem failed: the SDK refused');
    expect(existsSync(worktree)).toBe(true);
    const spec = readFileSync(specPath(s, worktree), 'utf8');
    expect(spec).toMatch(/^step: done\nstatus: done$/m);
    expect(spec).not.toContain('postmortem failed');
    expect(s.note(TICKET, 'qa')).toMatch(/— run failed after close: postmortem failed: the SDK refused\n/);

    const resumed = await s.cli(['resume', 'ZZ-1']);
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(s.launches.slice(-2).map((step) => step.role)).toEqual(['postmortem', 'postmortem']);
    expect(existsSync(worktree)).toBe(false);
    expect(s.vaultText(`${TICKET}/postmortem.md`)).toContain('The run went through.');
  });

  it('run: the post-mortem passes its entry in the stop, the run asks its actions live at the resume, and ticks each answer in the entry', async () => {
    const s = scene();
    await opened(s);
    const entry = ['## 2026-12-04 — ZZ-1, analyst → qa', '', '### Proposed actions', '- [ ] A1 — `AGENT.md`: "a line" — new', '- [ ] A2 — skill `date`: a skill — new'].join('\n');
    const prompts: string[] = [];
    s.script = async (act: ToolAct) => {
      if (act.step.role !== 'postmortem') return undefined;
      prompts.push(act.step.prompt);
      if (act.step.resumeSession) return { kind: 'ended', sessionId: '', text: '- [x] A1 — written: AGENT.md\n- [ ] A2 — refused: "not now"' };
      expect(await act.call('ask_owner', { questions: [{ id: 'A1', options: [{ key: 'yes', label: 'yes' }], recommended: 'yes' }] })).toMatch(/not found|Unknown tool|not served/i);
      const line = `2 actions proposed: ${TICKET}/postmortem.md`;
      expect(await act.call('stop', { name: 'postmortem-actions', line, entry })).toBe('stopped: postmortem-actions. End your step now.');
      return { kind: 'ended', sessionId: '', text: 'I stopped for the owner.' };
    };
    const started = await s.cli(['start', 'ZZ-1']);
    expect(started.code).toBe(EXIT.suspended);
    expect(started.err[0]).toBe(`ZZ-1: suspended at postmortem-actions: 2 actions proposed: ${TICKET}/postmortem.md`);
    const terminal = new ScriptedTerminal([{ key: 'yes', words: 'go' }, { key: 'no', words: 'not now' }]);
    const resumed = await s.cli(['resume', 'ZZ-1'], { terminal });
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(terminal.shown).toEqual(['A1 — `AGENT.md`: "a line" — new', 'A2 — skill `date`: a skill — new']);
    expect(prompts.at(-1)).toContain('A1: yes "go"\nA2: no "not now"');
    const written = s.vaultText(`${TICKET}/postmortem.md`);
    expect(count(written, '### Proposed actions')).toBe(1);
    expect(written).not.toContain('I stopped for the owner.');
    expect(written.split('\n').filter((line) => / A[12] — /.test(line))).toEqual([
      '- [x] A1 — `AGENT.md`: "a line" — new — written: AGENT.md',
      '- [ ] A2 — skill `date`: a skill — new — refused by the owner: "not now"',
    ]);
  });

  it('run: without auto or a worktree, the post-mortem end commits the spec by path as docs(specs): close ZZ-1, and the spec is clean', async () => {
    const s = scene();
    await opened(s);
    const run = await s.cli(['start', 'ZZ-1']);
    expect(run.err).toEqual([]);
    expect(run.code).toBe(EXIT.done);
    const spec = 'docs/specs/ZZ-1-print-the-date.md';
    expect(quietGit(s.repo, ['status', '--porcelain', '--', spec])).toBe('');
    expect(quietGit(s.repo, ['log', '-1', '--format=%s', '--', spec])).toBe('docs(specs): close ZZ-1');
    expect(quietGit(s.repo, ['log', '--format=%s', '--grep=^docs(specs): close ZZ-1$'])).toBe('docs(specs): close ZZ-1');
    expect(s.note(TICKET, 'qa')).not.toContain('close commit failed');
  });

  it("run: the record keeps the spec's last text when close took its worktree", async () => {
    const s = scene();
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    expect((await record.spec()).status).toBe('todo');
    renameSync(specPath(s), `${specPath(s)}.gone`);
    expect(await record.spec()).toMatchObject({ id: 'ZZ-1', status: 'todo' });
    expect((await record.specLog()).at(-1)).toMatch(/— spec opened on `ZZ-1`$/);
  });
});
