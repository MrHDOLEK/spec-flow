import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { finished, type SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { BOARD, dedicatedBranchOf } from '../processes/spec-flow/values/index.ts';
import { type ScratchFlow, scratchFlow } from '../flow-record/scratch-flow.fixture.ts';
import { markdownTable } from '../lib/markdown-sections/index.ts';
import { GitVersionHistory, repoPlace, commitClosedSpec, inLinkedWorktree, specWorktree, worktreeClose, worktreeOpen } from '../adapters/version-history/index.ts';
import { gitIn, guardedTestGit } from '../adapters/version-history/git-repository.fixture.ts';
import { DiskRepositoryFiles } from '../adapters/spec-files/index.ts';
import { HistorySliceWorktrees } from '../processes/spec-flow/io/index.ts';
import { sessionOperations } from '../processes/spec-flow/api/index.ts';
import { specNew } from '../processes/spec-flow/api/index.ts';
import { markDedicated, worktreeWanted } from '../adapters/spec-files/index.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { installPath } from '../lib/install-root/index.ts';

const REPOSITORY_LINT_CONFIG = installPath('.markdownlint-cli2.yaml');

const commands = guardedTestGit();

const markdownlint = (process.env.PATH ?? '')
  .split(':')
  .map((folder) => join(folder, 'markdownlint-cli2'))
  .find((path) => existsSync(path));

function lintedSpec(specPath: string): { code: number; out: string } {
  const box = mkdtempSync(join(tmpdir(), 'spec-run-spec-lint-'));
  const config = readFileSync(REPOSITORY_LINT_CONFIG, 'utf8').replace(/^(gitignore|globs|ignores):[\s\S]*?(?=^config:)/m, '');
  writeFileSync(join(box, '.markdownlint-cli2.yaml'), config);
  writeFileSync(join(box, 'spec.md'), readFileSync(specPath, 'utf8'));
  const run = spawnSync(markdownlint ?? 'markdownlint-cli2', ['spec.md'], { cwd: box, encoding: 'utf8' });
  rmSync(box, { recursive: true, force: true });
  return { code: run.status ?? 1, out: `${run.stdout}${run.stderr}` };
}

function testGit(dir: string, ...args: string[]): void {
  spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...args]);
}

function gitRepo(path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  spawnSync('git', ['init', '-q', '-b', 'main', path]);
  testGit(path, 'commit', '-q', '--allow-empty', '-m', 'chore: init');
}

function count(path: string, line: string): number {
  return readFileSync(path, 'utf8').split('\n').filter((candidate) => candidate === line).length;
}

describe('flow: the worktrees', { timeout: PROCESS_TEST_MS }, () => {
  let flow: ScratchFlow;
  let ports: SpecFlowPorts;
  let main: string;
  let worktree: string;
  let specPath: string;
  let busy: ChildProcess | undefined;

  beforeAll(() => {
    flow = scratchFlow();
    ports = flow.ports;
    main = join(flow.folder, 'wt', 'app');
    gitRepo(main);
    ports.place = {
      repo: main,
      repoName: 'app',
      branch: 'main',
      branchTag: 'main',
      specRoot: join(flow.folder, 'wt-root'),
      specRootOverride: flow.specRoot,
    };
    mkdirSync(ports.place.specRoot);
    writeFileSync(join(ports.place.specRoot, 'README.md'), '');
  });

  afterAll(() => {
    busy?.kill();
  });

  it('flow: no line and no word: no worktree', () => {
    expect(worktreeWanted(ports.place.specRoot, '')).toBe(false);
  });

  it('flow: the word worktree asks for one', () => {
    expect(worktreeWanted(ports.place.specRoot, 'worktree')).toBe(true);
  });

  it('flow: the hook line asks for one', () => {
    writeFileSync(join(ports.place.specRoot, 'README.md'), '- **Worktree:** yes\n');
    expect(worktreeWanted(ports.place.specRoot, '')).toBe(true);
  });

  it('flow: the word noworktree beats the hook line', () => {
    expect(worktreeWanted(ports.place.specRoot, 'noworktree')).toBe(false);
  });

  it('flow: the main checkout is not a linked worktree', async () => {
    expect(await inLinkedWorktree(commands, ports.place.repo)).toBe(false);
  });

  it('flow: worktree_open makes the branch beside the repository and moves the flow into it', async () => {
    ports.place = await worktreeOpen(commands, ports.place, 'HL-1');
    worktree = join(dirname(main), 'app-HL-1');
    expect(existsSync(worktree)).toBe(true);
    expect(ports.place.repo).toBe(worktree);
    expect(ports.place.branch).toBe('HL-1');
    expect(ports.place.branchTag).toBe('HL-1');
    expect((await gitIn(worktree, ['branch', '--show-current'])).stdout).toBe('HL-1');
  });

  it('flow: the worktree is linked', async () => {
    expect(await inLinkedWorktree(commands, ports.place.repo)).toBe(true);
  });

  it('flow: a hook missing in the new worktree is copied there', () => {
    expect(readFileSync(join(worktree, 'docs', 'specs', 'README.md'), 'utf8')).toContain('Worktree');
  });

  it('flow: an existing branch is refused', async () => {
    await expect(worktreeOpen(commands, ports.place, 'HL-1')).rejects.toThrow('worktree not opened');
  });

  it('flow: spec_worktree finds the worktree that holds a spec', async () => {
    specPath = join(worktree, 'docs', 'specs', 'HL-1-a.md');
    writeFileSync(specPath, '---\nid: HL-1\nmode: session\nbranch: HL-1\n---\n\n## Log\n');
    expect(await specWorktree(commands, main, 'HL-1')).toBe(worktree);
  });

  it('flow: spec_worktree prints nothing for an unknown spec', async () => {
    expect(await specWorktree(commands, main, 'HL-99')).toBe('');
  });

  it('flow: a worktree the flow did not make stays', async () => {
    expect((await worktreeClose(commands, main, dedicatedBranchOf(readFileSync(specPath, 'utf8')))).closed).toBe(true);
    expect(existsSync(worktree)).toBe(true);
  });

  it('flow: mark_dedicated writes one frontmatter line', () => {
    markDedicated(specPath);
    expect(count(specPath, 'worktree: dedicated')).toBe(1);
  });

  it('flow: mark_dedicated twice still writes one line', () => {
    markDedicated(specPath);
    expect(count(specPath, 'worktree: dedicated')).toBe(1);
  });

  it('flow: uncommitted files keep the worktree', async () => {
    writeFileSync(join(worktree, 'stray'), '');
    expect((await worktreeClose(commands, worktree, dedicatedBranchOf(readFileSync(specPath, 'utf8')))).closed).toBe(false);
    expect(existsSync(worktree)).toBe(true);
    rmSync(join(worktree, 'stray'));
    writeFileSync(join(main, '.git', 'info', 'exclude'), 'docs/specs/\n');
  });

  it('flow: a process running there keeps the worktree', async () => {
    busy = spawn('sleep', ['60'], { cwd: worktree, stdio: 'ignore' });
    await sleep(1000);
    const answer = await worktreeClose(commands, worktree, dedicatedBranchOf(readFileSync(specPath, 'utf8')));
    busy.kill();
    await new Promise((resolve) => busy?.once('exit', resolve));
    busy = undefined;
    expect(answer.closed).toBe(false);
    expect(answer.text).toContain('is in use by');
    expect(existsSync(worktree)).toBe(true);
  });

  it('flow: an idle dedicated worktree is removed and the branch stays', async () => {
    const answer = await worktreeClose(commands, worktree, dedicatedBranchOf(readFileSync(specPath, 'utf8')));
    expect(answer.closed).toBe(true);
    expect(existsSync(worktree)).toBe(false);
    expect((await gitIn(main, ['rev-parse', '-q', '--verify', 'refs/heads/HL-1'])).code).toBe(0);
  });

  it('flow: flow files outside git move to the main checkout first', () => {
    expect(existsSync(join(main, 'docs', 'specs', 'HL-1-a.md'))).toBe(true);
  });
});

describe('spec_new', { timeout: PROCESS_TEST_MS }, () => {
  const hook = '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n- **Worktree:** no\n';

  function opened(): { flow: ScratchFlow; repo: string } {
    const flow = scratchFlow({ board: '---\nkanban-plugin: basic\n---\n\n## Backlog\n\n## Analyst\n\n## Researcher\n\n## Developer\n\n## Done\n' });
    const repo = join(flow.folder, 'gate');
    gitRepo(repo);
    mkdirSync(join(repo, 'docs', 'specs'), { recursive: true });
    writeFileSync(join(repo, 'docs', 'specs', 'README.md'), hook);
    flow.ports.place = {
      repo,
      repoName: 'gate',
      branch: 'main',
      branchTag: 'main',
      specRoot: join(repo, 'docs', 'specs'),
      specRootOverride: undefined,
    };
    mkdirSync(join(flow.vaultFolder, 'Tickets', 'ZZ-4-older'), { recursive: true });
    return { flow, repo };
  }

  it('spec_new: opens a run spec with its ticket folder, its card in Backlog and the work in the analyst note', async () => {
    const { flow } = opened();
    const answer = await specNew(flow.ports, { title: 'Print the date', work: 'The long form.\n\nTwo paragraphs.\n' });
    const name = 'ZZ-5-print-the-date';
    const spec = readFileSync(answer.spec.path, 'utf8').split('\n');
    expect(answer.spec.id).toBe('ZZ-5');
    expect(spec).toContain('mode: run');
    expect(spec).toContain('status: todo');
    expect(spec).toContain(`vault: Tickets/${name}`);
    expect(readFileSync(join(flow.vaultFolder, BOARD), 'utf8')).toContain(`## Backlog\n\n- [ ] [[Tickets/${name}/_index|ZZ-5 · Print the date]]`);
    expect(readFileSync(join(flow.vaultFolder, 'Tickets', name, '_index.md'), 'utf8')).toContain('mode: run');
    const analyst = readFileSync(join(flow.vaultFolder, 'Tickets', name, '01-analyst.md'), 'utf8');
    expect(analyst).toContain('## Work\n\nThe long form.\n\nTwo paragraphs.\n\n## Clarify');
    expect(analyst).toMatch(/\n- [0-9-]+ [0-9:]+ — work written\n$/);
    expect(answer.text).toContain('next: spec-run start ZZ-5');
  });

  it('spec_new: a brief or work that fails the notes lint is refused before anything is made', async () => {
    const { flow, repo } = opened();
    const board = readFileSync(join(flow.vaultFolder, BOARD), 'utf8');
    await expect(specNew(flow.ports, { title: 'Print the date', work: 'The long form.\n\n<div>inline</div>', worktree: true })).rejects.toThrow(
      'lint: the Work section breaks the notes rules, nothing written: MD033/no-inline-html line 3',
    );
    await expect(specNew(flow.ports, { title: 'Print the date', brief: 'Why <b>now</b>.' })).rejects.toThrow(
      'lint: the Why section breaks the notes rules, nothing written: MD033/no-inline-html line 1',
    );
    expect(readdirSync(flow.ports.place.specRoot)).toEqual(['README.md']);
    expect(existsSync(join(dirname(repo), 'gate-ZZ-5'))).toBe(false);
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('main');
    expect(readdirSync(join(flow.vaultFolder, 'Tickets'))).toEqual(['ZZ-4-older']);
    expect(readFileSync(join(flow.vaultFolder, BOARD), 'utf8')).toBe(board);
  });

  it('spec_new: an ID that exists in the vault is refused', async () => {
    const { flow } = opened();
    await expect(specNew(flow.ports, { id: 'ZZ-4', title: 'Again' })).rejects.toThrow('ZZ-4 exists');
    expect(readdirSync(flow.ports.place.specRoot)).toEqual(['README.md']);
  });

  it('spec_new: auto on the default branch switches to a branch named for the ID', async () => {
    const { flow, repo } = opened();
    const answer = await specNew(flow.ports, { id: 'ZZ-9', title: 'Auto run', brief: 'Why it matters.', auto: true });
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('ZZ-9');
    const spec = readFileSync(answer.spec.path, 'utf8').split('\n');
    expect(spec).toContain('branch: ZZ-9');
    expect(spec).toContain('auto: true');
    expect(readFileSync(join(flow.vaultFolder, 'Tickets', 'ZZ-9-auto-run', 'summary.md'), 'utf8')).toContain(
      '## Why\n\nWhy it matters.\n',
    );
  });

  it('spec_new: a second spec_new in one session reads the branch again and stays on the one the first made', async () => {
    const { flow, repo } = opened();
    const operation = sessionOperations.find((candidate) => candidate.name === 'spec_new');
    const session = { flow: flow.ports, runHolds: async () => false, runStatus: async () => 'no run' };
    const first = await operation?.run(session, { title: 'First thing' });
    expect(first).toContain('branch: ZZ-5');
    const second = await operation?.run(session, { title: 'Second thing' });
    expect(second).toContain('branch: ZZ-5');
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('ZZ-5');
    expect((await gitIn(repo, ['rev-parse', '-q', '--verify', 'refs/heads/ZZ-6'])).code).not.toBe(0);
  });

  it('spec_new: worktree opens a dedicated worktree beside the repository', async () => {
    const { flow, repo } = opened();
    const answer = await specNew(flow.ports, { title: 'In a worktree', worktree: true });
    const path = join(dirname(repo), 'gate-ZZ-5');
    expect(answer.spec.path).toBe(join(path, 'docs', 'specs', 'ZZ-5-in-a-worktree.md'));
    expect(readFileSync(answer.spec.path, 'utf8').split('\n')).toContain('worktree: dedicated');
    expect((await gitIn(path, ['branch', '--show-current'])).stdout).toBe('ZZ-5');
  });

  it('spec_new: a fix enters at the developer with a plan of one task', async () => {
    const { flow } = opened();
    const answer = await specNew(flow.ports, { title: 'Date prints twice', kind: 'fix', brief: 'today.sh prints the date twice' });
    const spec = readFileSync(answer.spec.path, 'utf8');
    expect(spec).toContain('step: developer');
    expect(spec).toContain('status: doing');
    expect(spec).toContain('- [ ] 1. fix: today.sh prints the date twice — proved by');
    expect(readFileSync(join(flow.vaultFolder, BOARD), 'utf8')).toContain('## Developer\n\n- [ ] [[Tickets/ZZ-5-date-prints-twice/_index');
  });

  it('markdown table: a fix spec opens with its gate table aligned', async () => {
    const { flow } = opened();
    const answer = await specNew(flow.ports, { title: 'Date prints twice', kind: 'fix', brief: 'today.sh prints | twice' });
    const spec = readFileSync(answer.spec.path, 'utf8');
    expect(spec).toContain(
      markdownTable(
        ['Behaviour', 'Where', 'Command', 'Result'],
        [['today.sh prints | twice: gone', '`<a place from the hook>`', '`<command>`', '—']],
      ),
    );
  });

  it.skipIf(markdownlint === undefined)('spec_new: a new spec and a fix spec pass markdownlint, in the Nix shell', async () => {
    const { flow } = opened();
    const plain = await specNew(flow.ports, { title: 'Plain change', brief: 'one line' });
    expect(lintedSpec(plain.spec.path)).toEqual({ code: 0, out: expect.stringContaining('0 issues') });
    const fix = await specNew(flow.ports, { title: 'Date prints twice', kind: 'fix', brief: 'today.sh prints twice' });
    expect(lintedSpec(fix.spec.path)).toEqual({ code: 0, out: expect.stringContaining('0 issues') });
  });

  it('spec_new: on the default branch it switches to a new branch named for the ID', async () => {
    const { flow, repo } = opened();
    const answer = await specNew(flow.ports, { title: 'Plain change' });
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('ZZ-5');
    expect(readFileSync(answer.spec.path, 'utf8').split('\n')).toContain('branch: ZZ-5');
    expect(answer.text).toContain('branch: ZZ-5\n');
  });

  it('spec_new: an issue names the branch in place and in the worktree', async () => {
    const { flow, repo } = opened();
    const answer = await specNew(flow.ports, { title: 'From an issue', issue: 42 });
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('42');
    expect(readFileSync(answer.spec.path, 'utf8')).toContain('tags: [spec/ZZ-5, step/analyst, branch/42, status/todo]');
    const other = opened();
    const inWorktree = await specNew(other.flow.ports, { title: 'Issue worktree', issue: 43, worktree: true });
    expect((await gitIn(join(dirname(other.repo), 'gate-43'), ['branch', '--show-current'])).stdout).toBe('43');
    expect((await gitIn(other.repo, ['branch', '--show-current'])).stdout).toBe('main');
    expect(readFileSync(inWorktree.spec.path, 'utf8').split('\n')).toContain('branch: 43');
  });

  it('spec_new: an issue that is no positive integer is refused', async () => {
    const { flow } = opened();
    await expect(specNew(flow.ports, { title: 'Bad issue', issue: 0 })).rejects.toThrow('issue');
    await expect(specNew(flow.ports, { title: 'Bad issue', issue: 1.5 })).rejects.toThrow('issue');
    expect(readdirSync(flow.ports.place.specRoot)).toEqual(['README.md']);
  });

  it('spec_new: on another branch it stays and records that branch', async () => {
    const { flow, repo } = opened();
    testGit(repo, 'switch', '-q', '-c', 'feature/date');
    flow.ports.place = { ...flow.ports.place, branch: 'feature/date', branchTag: 'feature-date' };
    const answer = await specNew(flow.ports, { title: 'On a feature', issue: 44 });
    expect((await gitIn(repo, ['branch', '--show-current'])).stdout).toBe('feature/date');
    expect(readFileSync(answer.spec.path, 'utf8').split('\n')).toContain('branch: feature/date');
    expect((await gitIn(repo, ['branch', '--list', '44'])).stdout).toBe('');
  });

  it('spec_new: a continue enters at the researcher with the old Why and What as the analyst work', async () => {
    const { flow } = opened();
    const answer = await specNew(flow.ports, { title: 'More dates', kind: 'continue', work: '## Why\n\nOld why.\n\n## What\n\nOld what.' });
    const spec = readFileSync(answer.spec.path, 'utf8');
    expect(spec).toContain('step: researcher');
    expect(spec).toContain('status: todo');
    const analyst = readFileSync(join(flow.vaultFolder, 'Tickets', 'ZZ-5-more-dates', '01-analyst.md'), 'utf8');
    expect(analyst).toContain('## Work\n\n## Why\n\nOld why.\n\n## What\n\nOld what.\n');
    expect(analyst).toMatch(/\n- [0-9-]+ [0-9:]+ — work written\n- [0-9-]+ [0-9:]+ — feedback written\n$/);
    expect(await finished(flow.ports, answer.spec, 'analyst')).toBe(true);
    expect(readFileSync(join(flow.vaultFolder, BOARD), 'utf8')).toContain('## Researcher\n\n- [ ] [[Tickets/ZZ-5-more-dates/_index');
    await expect(specNew(flow.ports, { title: 'No record', kind: 'continue' })).rejects.toThrow('work');
  });
});

describe('git without the vault key', { timeout: PROCESS_TEST_MS }, () => {
  it('run: the run\'s git and its hooks run without SPEC_VAULT_KEY', async () => {
    const root = scratchFlow().folder;
    const repo = join(root, 'keyless');
    gitRepo(repo);
    const hooks = join(root, 'hooks');
    const seen = join(root, 'seen');
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, 'post-checkout'), `#!/bin/sh\necho "key=\${SPEC_VAULT_KEY:-none}" >> '${seen}'\n`, { mode: 0o755 });
    testGit(repo, 'config', 'core.hooksPath', hooks);
    const before = process.env.SPEC_VAULT_KEY;
    process.env.SPEC_VAULT_KEY = 'secret-value';
    try {
      await worktreeOpen(commands, await repoPlace(commands, repo), 'keyless-1');
      await new HistorySliceWorktrees({ history: new GitVersionHistory(commands), files: new DiskRepositoryFiles() }, repo, 'main').ensure('S1');
    } finally {
      if (before === undefined) delete process.env.SPEC_VAULT_KEY;
      else process.env.SPEC_VAULT_KEY = before;
    }
    const hookLines = readFileSync(seen, 'utf8');
    rmSync(root, { recursive: true, force: true });
    expect(hookLines).toBe('key=none\nkey=none\n');
  });
});

describe('record: the close commit', { timeout: PROCESS_TEST_MS }, () => {
  const roots: string[] = [];

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function refusingRepo(): { repo: string; spec: string } {
    const root = mkdtempSync(join(tmpdir(), 'spec-run-close-'));
    roots.push(root);
    const repo = join(root, 'repo');
    gitRepo(repo);
    const hooks = join(root, 'hooks');
    mkdirSync(hooks);
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(hooks, 'pre-commit'), 0o755);
    spawnSync('git', ['-C', repo, 'config', 'core.hooksPath', hooks]);
    const spec = join(repo, 'docs', 'specs', 'ZZ-1-a.md');
    mkdirSync(dirname(spec), { recursive: true });
    writeFileSync(spec, 'id: ZZ-1\n');
    return { repo, spec };
  }

  it("record: the close commit aligns the spec's tables first", async () => {
    const repo = join(mkdtempSync(join(tmpdir(), 'spec-run-close-')), 'repo');
    gitRepo(repo);
    const spec = join(repo, 'docs', 'specs', 'ZZ-1-a.md');
    mkdirSync(dirname(spec), { recursive: true });
    writeFileSync(spec, '# ZZ-1\n\n| # | Result |\n|---|---|\n| G1 | ✅ ran |\n');
    testGit(repo, 'config', 'user.name', 't');
    testGit(repo, 'config', 'user.email', 't@t');
    testGit(repo, 'config', 'core.hooksPath', '/dev/null');
    expect(await commitClosedSpec(commands, repo, spec, 'ZZ-1')).toBeUndefined();
    const aligned = `# ZZ-1\n\n${markdownTable(['#', 'Result'], [['G1', '✅ ran']])}\n`;
    expect((await gitIn(repo, ['show', 'HEAD:docs/specs/ZZ-1-a.md'])).stdout).toBe(aligned.trimEnd());
    expect(readFileSync(spec, 'utf8')).toBe(aligned);
  });

  it('record: a close commit that a hook refuses leaves a new spec unstaged', async () => {
    const { repo, spec } = refusingRepo();
    expect(await commitClosedSpec(commands, repo, spec, 'ZZ-1')).toBeTruthy();
    expect((await gitIn(repo, ['diff', '--cached', '--name-only'])).stdout).toBe('');
    expect((await gitIn(repo, ['status', '--porcelain'])).stdout).toBe('?? docs/');
  });

  it('record: a close commit that a hook refuses leaves a changed spec unstaged', async () => {
    const { repo, spec } = refusingRepo();
    testGit(repo, 'add', '--', spec);
    testGit(repo, 'commit', '-q', '-m', 'spec');
    writeFileSync(spec, 'id: ZZ-1\nstatus: done\n');
    expect(await commitClosedSpec(commands, repo, spec, 'ZZ-1')).toBeTruthy();
    expect((await gitIn(repo, ['diff', '--cached', '--name-only'])).stdout).toBe('');
    expect((await gitIn(repo, ['status', '--porcelain'])).stdout).toBe(' M docs/specs/ZZ-1-a.md');
  });
});
