import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EXIT } from '../cli.ts';
import { alignTables } from '../lib/markdown-sections/index.ts';
import { ScriptedTerminal } from './actor-script.fixture.ts';
import { QA_UNFINISHED } from '../processes/spec-flow/values/index.ts';
import { pullRequestTitle } from '../processes/spec-flow/values/index.ts';
import { type ToolAct, writeFeedback } from './tool-launch.fixture.ts';
import { quietGit } from './vault-scene.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { acceptedThroughFinalReview, autoPrScene, cleanScenes, opened, scene, specPath, TICKET } from './join-scene.fixture.ts';

afterEach(cleanScenes);

describe('the join over a vault in a folder: auto and the pull request', { timeout: PROCESS_TEST_MS }, () => {
  it('run: with auto, final_review stops the run at final-review, and an accept writes the paused rows and goes to close', async () => {
    const s = scene();
    await opened(s, '--auto');
    const gate = ['| Behaviour | Where | Command | Result |', '|---|---|---|---|', '| prints | laptop | `date` | ✅ 2026-12-04 |', '| deploys | cluster | `make deploy` | ⏸ final review: make deploy |', '| pays | cloud | `make gpu` | ⏸ final review: make gpu |'];
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'qa' || act.step.step !== 'feedback') return undefined;
      const text = readFileSync(specPath(s), 'utf8');
      if (!text.includes('make deploy')) writeFileSync(specPath(s), text.replace('\n## Log', `\n## Plan\n\n${gate.join('\n')}\n\n## Log`));
      await writeFeedback(act);
      expect(await act.call('final_review', { body: '- D1 assumed — auto' })).toBe('stopped: final-review. End your step now.');
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1']);
    expect(started.code).toBe(EXIT.suspended);
    expect(started.err[0]).toBe('ZZ-1: suspended at final-review: final review: waiting on the owner');
    expect(readFileSync(specPath(s), 'utf8')).toMatch(/^step: qa\nstatus: blocked$/m);
    expect(s.vaultText(`${TICKET}/summary.md`)).toContain('## Final review\n\n- D1 assumed — auto\n');
    expect(s.note(TICKET, 'qa')).toMatch(/— run suspended: final-review: final review: waiting on the owner\n/);

    const launched = s.launches.length;
    const terminal = new ScriptedTerminal([
      { key: 'accept', words: 'fine' },
      { key: 'shown', words: 'deployed to staging' },
      { key: 'skip', words: 'too costly now' },
    ]);
    const resumed = await s.cli(['resume', 'ZZ-1'], { terminal });
    expect(resumed.err).toEqual([]);
    expect(resumed.code).toBe(EXIT.done);
    expect(terminal.shown.slice(1)).toEqual(['⏸ make deploy: what did it show?', '⏸ make gpu: what did it show?']);
    expect(s.launches.slice(launched).map((step) => step.owner)).toEqual(['close', 'postmortem']);
    const spec = readFileSync(specPath(s), 'utf8');
    expect(spec).toMatch(/^\| deploys +\| cluster +\| `make deploy` +\| ✅ deployed to staging \(owner, \d{4}-\d{2}-\d{2}\) +\|$/m);
    expect(spec).toMatch(/^\| pays +\| cloud +\| `make gpu` +\| ⏭ not run — too costly now, \d{4}-\d{2}-\d{2} +\|$/m);
    expect(spec).toMatch(/^\| prints +\| laptop +\| `date` +\| ✅ 2026-12-04 +\|$/m);
    expect(alignTables(spec)).toBe(spec);
    expect(s.note(TICKET, 'qa')).toMatch(/— final review accepted: fine\n/);
    expect(spec).toMatch(/— qa done: qa feedback\n/);
    expect(spec).toMatch(/^step: done\nstatus: done$/m);
  });

  it('run: resume --noauto at the final review uses the leaving-auto round as the review and closes', async () => {
    const s = scene();
    await opened(s, '--auto');
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.suspended);
    const terminal = new ScriptedTerminal([]);
    const left = await s.cli(['resume', 'ZZ-1', '--noauto'], { terminal });
    expect(left.err).toEqual([]);
    expect(left.code).toBe(EXIT.done);
    expect(terminal.shown).toEqual([]);
    expect(s.note(TICKET, 'qa')).toMatch(/— final review accepted: leaving auto\n/);
    expect(readFileSync(specPath(s), 'utf8')).toMatch(/^step: done\nstatus: done$/m);
  });

  it("run: a final review whose qa note has no feedback written stops at blocks without asking the owner, and the owner is asked once after qa writes it", async () => {
    const s = scene();
    await opened(s, '--auto');
    let reviews = 0;
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'qa') return undefined;
      if (act.step.step === 'work') {
        await act.call('note_log', { line: 'work written' });
        if (reviews > 0) return { kind: 'ended', sessionId: '', text: '' };
      }
      if (reviews > 0) await writeFeedback(act);
      reviews += 1;
      await act.call('final_review', { body: '- D1 assumed — auto' });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.suspended);
    const unasked = new ScriptedTerminal([]);
    const blocked = await s.cli(['resume', 'ZZ-1'], { terminal: unasked });
    expect(unasked.shown).toEqual([]);
    expect(blocked.code).toBe(EXIT.suspended);
    expect(blocked.err[0]).toBe(`ZZ-1: suspended at blocks: ${QA_UNFINISHED}`);
    expect(s.launches.map((step) => step.owner)).not.toContain('close');
    expect(s.note(TICKET, 'qa')).not.toContain('final review accepted');
    expect(readFileSync(specPath(s), 'utf8')).toMatch(/^step: qa\nstatus: blocked$/m);

    expect((await s.cli(['resume', 'ZZ-1'])).code).toBe(EXIT.suspended);
    const once = new ScriptedTerminal([{ key: 'accept', words: 'now fine' }]);
    const accepted = await s.cli(['resume', 'ZZ-1'], { terminal: once });
    expect(once.shown).toHaveLength(1);
    expect(accepted.err).toEqual([]);
    expect(accepted.code).toBe(EXIT.done);
    expect(s.note(TICKET, 'qa')).toMatch(/— final review accepted: now fine\n/);
  });

  it('run: with auto, a qa that logs its feedback and fails before final_review stops at final-review on the resume, and nothing closes or pushes', async () => {
    const { s, ghLog, remote } = autoPrScene('PRIVATE');
    await opened(s, '--auto');
    let failed = false;
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'qa' || act.step.step !== 'feedback' || failed) return undefined;
      failed = true;
      await writeFeedback(act);
      return { kind: 'failed', sessionId: '', reason: 'usage limit hit before final_review' };
    };
    expect((await s.cli(['start', 'ZZ-1'])).code).toBe(EXIT.failed);
    const resumed = await s.cli(['resume', 'ZZ-1']);
    expect(resumed.code).toBe(EXIT.suspended);
    expect(resumed.err[0]).toMatch(/^ZZ-1: suspended at final-review: /);
    expect(s.launches.map((step) => step.owner)).not.toContain('close');
    expect(readFileSync(ghLog, 'utf8')).not.toContain('pr create');
    expect(quietGit(remote, ['branch', '--list'])).toBe('');
    expect(readFileSync(specPath(s), 'utf8')).toMatch(/^step: qa\nstatus: blocked$/m);
  });

  it('run: with auto, the run commits the spec, pushes the branch and opens the pull request with --head from the worktree, then removes it', async () => {
    const { s, ghLog, remote } = autoPrScene('PRIVATE');
    await opened(s, '--worktree', '--auto');
    const worktree = join(s.root, 'repo-ZZ-1');
    s.script = async (act: ToolAct) => {
      if (act.step.role !== 'close') return undefined;
      quietGit(worktree, ['add', '-A']);
      quietGit(worktree, ['commit', '-q', '-m', 'close ZZ-1']);
      return { kind: 'ended', sessionId: '', text: 'closed' };
    };
    await acceptedThroughFinalReview(s, worktree);
    const calls = readFileSync(ghLog, 'utf8');
    expect(calls).toContain(`${worktree} | repo view acme/print-date --json visibility,defaultBranchRef\n`);
    expect(calls).toContain(`${worktree} | pr create --repo acme/print-date --head ZZ-1 --title - ZZ-1 Print the date --body Spec ZZ-1`);
    expect(quietGit(remote, ['for-each-ref', '--format=%(refname)'])).toBe('refs/heads/ZZ-1');
    expect(quietGit(remote, ['log', '-1', '--format=%s', 'ZZ-1'])).toBe('docs(specs): close ZZ-1');
    const qa = s.note(TICKET, 'qa').trimEnd().split('\n');
    expect(qa.at(-2)).toMatch(/— pull request: https:\/\/example\.invalid\/pull\/7$/);
    expect(qa.at(-1)).toMatch(/— worktree removed: .*repo-ZZ-1, branch ZZ-1 stays$/);
    expect(existsSync(worktree)).toBe(false);
  });

  it('run: with auto, a public or unknown visibility pushes nothing, opens no pull request and logs why in the qa note', async () => {
    for (const [visibility, printed] of [['PUBLIC', 'PUBLIC'], ['', 'nothing']] as const) {
      const { s, ghLog, remote } = autoPrScene(visibility);
      await opened(s, '--auto');
      await acceptedThroughFinalReview(s);
      expect(readFileSync(ghLog, 'utf8')).not.toContain('pr create');
      expect(quietGit(remote, ['branch', '--list'])).toBe('');
      expect(s.note(TICKET, 'qa').trimEnd().split('\n').at(-1)).toMatch(
        new RegExp(`— no pull request: gh repo view acme/print-date --json visibility,defaultBranchRef printed ${printed}\\. A public repository, or one whose visibility is unknown, waits for the owner: ZZ-1 is not pushed$`),
      );
    }
  });

  it('run: with auto, a refused pull-request check logs its message in the qa note and pushes nothing, while the spec still gets its close commit', async () => {
    const s = scene();
    await opened(s, '--auto');
    s.script = async (act: ToolAct) => {
      if (act.step.role !== 'close') return undefined;
      quietGit(s.repo, ['add', '-A']);
      quietGit(s.repo, ['commit', '-q', '-m', 'close ZZ-1']);
      return { kind: 'ended', sessionId: '', text: 'closed' };
    };
    await acceptedThroughFinalReview(s);
    expect(s.note(TICKET, 'qa').trimEnd().split('\n').at(-1)).toMatch(/— no pull request: the project hook has no '- \*\*Auto PR:\*\* yes'$/);
    expect(quietGit(s.repo, ['log', '-1', '--format=%s', 'ZZ-1'])).toBe('docs(specs): close ZZ-1');
    expect(quietGit(s.repo, ['remote'])).toBe('');
  });

  it('run: the pull request title names the issue, or else the spec ID', () => {
    const spec = { id: 'ZZ-1', title: 'Print the date' } as Parameters<typeof pullRequestTitle>[0];
    expect(pullRequestTitle(spec, '42')).toEqual({ title: '#42 - Print the date', body: 'Closes #42' });
    expect(pullRequestTitle(spec, 'ZZ-1')).toEqual({ title: '- ZZ-1 Print the date', body: 'Spec ZZ-1' });
  });
});
