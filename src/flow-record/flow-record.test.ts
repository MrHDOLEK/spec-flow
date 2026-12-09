import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyReadsLeft, folderVault, setEmptyReads } from '#adapters/notes-folder/folder-vault.fixture.ts';
import { systemTextClock } from '#lib/clock';
import { markdownTable } from '#lib/markdown-sections';
import type { SpecFlowPorts } from '#processes/spec-flow/io';
import { guardedVault } from '#adapters/note-write-lock';
import { type GhStandIn, ghStandIn, repoViewJson } from '#adapters/version-history/gh-stand-in.fixture.ts';
import { autoAnswers, finished, noteLog, openNote, sectionLine, setSection } from '#processes/spec-flow/io';
import { autoPrCheck, openPullRequest, repoPlace } from '#adapters/version-history';
import { gitIn, guardedTestGit } from '#adapters/version-history/git-repository.fixture.ts';
import { notePath, pausedRows, type RepoPlace, type Spec, withRowResults } from '#processes/spec-flow/values';
import { type ScratchFlow, scratchFlow } from './scratch-flow.fixture.ts';
import { resolveSpec } from '#adapters/spec-files';
import {
  appendPostmortem,
  bump,
  deleteSummary,
  finalReview,
  setAuto,
  tickPostmortemAction,
} from '#processes/spec-flow/io';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';

const SPEC_TEXT =
  '---\nid: ZZ-1\ntitle: A test\nstep: developer\nstatus: doing\nbranch: main\nrepo: x\nupdated: 2000-01-01\ntags: []\n---\n<!-- spec-card -->\n\n## Log\n';

function lines(path: string): string[] {
  return readFileSync(path, 'utf8').split('\n');
}

function same(a: string, b: string): boolean {
  return readFileSync(a, 'utf8') === readFileSync(b, 'utf8');
}

function sectionBody(path: string, section: string): string[] {
  const out: string[] = [];
  let inside = false;
  for (const line of lines(path)) {
    if (line === `## ${section}`) {
      inside = true;
      continue;
    }
    if (line.startsWith('## ')) inside = false;
    if (inside) out.push(line);
  }
  return out;
}

describe('flow: the record', { timeout: PROCESS_TEST_MS }, () => {
  let flow: ScratchFlow;
  let ports: SpecFlowPorts;
  let fake: string;
  let specPath: string;
  let spec: Spec;
  let qaNote: string;
  let developerNote: string;
  const body = (): string => join(flow.folder, 'body');
  const bodyText = (): string | undefined => (existsSync(body()) ? readFileSync(body(), 'utf8') : undefined);
  const emptyReads = (count: number): void => setEmptyReads(fake, count);

  beforeAll(async () => {
    flow = scratchFlow({ clock: systemTextClock });
    ports = flow.ports;
    fake = flow.vaultFolder;
    specPath = join(flow.specRoot, 'ZZ-1-a-test.md');
    writeFileSync(specPath, SPEC_TEXT);
    spec = await resolveSpec(ports, 'ZZ-1');
  });

  it('flow: a spec that names no folder gets one, and then names it', () => {
    expect(existsSync(join(fake, spec.index))).toBe(true);
    expect(lines(specPath)).toContain(`vault: ${spec.ticketFolder}`);
  });

  it('flow: a new index links its notes by full path and shows their short names', () => {
    const t = spec.ticketFolder;
    expect(lines(join(fake, spec.index))).toContain(
      `- [[${t}/summary|summary]] · [[${t}/01-analyst|01-analyst]] · [[${t}/02-researcher|02-researcher]] · [[${t}/03-architect|03-architect]] · [[${t}/04-developer|04-developer]] · [[${t}/05-qa|05-qa]] · [[${t}/postmortem|postmortem]]`,
    );
  });

  it('flow: a spec that names its folder never gets a second index', async () => {
    rmSync(join(fake, spec.index));
    emptyReads(0);
    spec = await resolveSpec(ports, 'ZZ-1');
    expect(existsSync(join(fake, spec.index))).toBe(false);
    writeFileSync(specPath, lines(specPath).filter((line) => !line.startsWith('vault: ')).join('\n'));
    spec = await resolveSpec(ports, 'ZZ-1');
    await openNote(ports, spec, 'qa', 'none', 'QA');
    qaNote = notePath(spec.ticketFolder, 'qa');
    writeFileSync(body(), 'the result\n');
  });

  it('flow: a spec not found leaves no earlier spec for a note to name', async () => {
    const tickets = readdirSync(join(fake, 'Tickets'));
    await expect(resolveSpec(ports, 'ZZ-404')).rejects.toThrow("No one spec for 'ZZ-404'");
    expect(readdirSync(join(fake, 'Tickets'))).toEqual(tickets);
  });

  it('flow: a resolve in another checkout than the first one resolves the spec of that checkout', async () => {
    const checkout = async (name: string, title: string): Promise<string> => {
      const repo = join(flow.folder, name);
      mkdirSync(join(repo, 'docs', 'specs'), { recursive: true });
      await gitIn(repo, ['init', '-q']);
      const text = SPEC_TEXT.replace('title: A test', `title: ${title}`).replace('repo: x\n', `repo: x\nvault: ${spec.ticketFolder}\n`);
      writeFileSync(join(repo, 'docs', 'specs', 'ZZ-1-a-test.md'), text);
      return repo;
    };
    const first = await checkout('first-checkout', 'First');
    const other = await checkout('other-checkout', 'Other');
    const contextIn = async (cwd: string): Promise<SpecFlowPorts> =>
      ({ ...flow.ports, documents: guardedVault({ commands: folderVault(fake), retryMs: 0 }), place: await repoPlace(guardedTestGit(), cwd) });
    const firstContext = await contextIn(first);
    const otherContext = await contextIn(other);
    expect(await resolveSpec(otherContext, 'ZZ-1')).toMatchObject({ title: 'Other', path: join(other, 'docs', 'specs', 'ZZ-1-a-test.md') });
    expect(await resolveSpec(firstContext, 'ZZ-1')).toMatchObject({ title: 'First', path: join(first, 'docs', 'specs', 'ZZ-1-a-test.md') });
  });

  it('flow: a section is written through three empty reads', async () => {
    emptyReads(3);
    await setSection(ports, qaNote, 'Work', bodyText());
    const note = lines(join(fake, qaNote));
    expect(note).toContain('the result');
    expect(note).toContain('## Feedback');
    expect(note.some((line) => /^- .* — opened$/.test(line))).toBe(true);
  });

  it('flow: a read that never recovers writes nothing and says so', async () => {
    copyFileSync(join(fake, qaNote), join(flow.folder, 'before'));
    writeFileSync(body(), 'another\n');
    emptyReads(99);
    await expect(setSection(ports, qaNote, 'Work', bodyText())).rejects.toThrow('lacks');
    emptyReads(0);
    expect(same(join(fake, qaNote), join(flow.folder, 'before'))).toBe(true);
  });

  it('flow: an empty body is refused before the note is read', async () => {
    writeFileSync(body(), '');
    emptyReads(1);
    await expect(setSection(ports, qaNote, 'Work', bodyText())).rejects.toThrow('missing or blank');
    expect(emptyReadsLeft(fake)).toBe('1');
    expect(same(join(fake, qaNote), join(flow.folder, 'before'))).toBe(true);
  });

  it('flow: a missing body is refused and writes nothing', async () => {
    emptyReads(0);
    await expect(setSection(ports, qaNote, 'Work', undefined)).rejects.toThrow('missing or blank');
    expect(same(join(fake, qaNote), join(flow.folder, 'before'))).toBe(true);
  });

  it('flow: a body of blank lines is refused and writes nothing', async () => {
    writeFileSync(body(), '\n  \n');
    emptyReads(0);
    await expect(setSection(ports, qaNote, 'Work', bodyText())).rejects.toThrow('missing or blank');
    expect(same(join(fake, qaNote), join(flow.folder, 'before'))).toBe(true);
  });

  it("flow: no ticket folder opens no note at the vault's root", async () => {
    await expect(openNote(ports, { id: spec.id, ticketFolder: '' }, 'qa', 'none', 'QA')).rejects.toThrow('no ticket folder');
    expect(existsSync(join(fake, '05-qa.md'))).toBe(false);
  });

  it('flow: no ticket folder logs to no note, before anything is read', async () => {
    emptyReads(1);
    await expect(async () => noteLog(ports, notePath('', 'qa'), 'work written')).rejects.toThrow('no ticket folder');
    expect(emptyReadsLeft(fake)).toBe('1');
    expect(existsSync(join(fake, '05-qa.md'))).toBe(false);
    emptyReads(0);
  });

  it('flow: a section line lands at the end of its section, dated by the clock', async () => {
    await openNote(ports, spec, 'developer', 'balanced', 'Developer');
    developerNote = notePath(spec.ticketFolder, 'developer');
    emptyReads(2);
    await sectionLine(ports, developerNote, 'Critique', 'round 1: one should');
    await sectionLine(ports, developerNote, 'Critique', 'round 2: green');
    const critique = sectionBody(join(fake, developerNote), 'Critique').filter((line) => line !== '');
    expect(`${critique.join('|')}|`).toMatch(/^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} — round 1: one should\|- [^|]* — round 2: green\|$/);
    expect(lines(join(fake, developerNote))).toContain('## Feedback');
  });

  it("flow: a note the CLI reads as nothing is read from the vault's folder on disk", async () => {
    const away = ports.documents.folderOnDisk;
    ports.documents.folderOnDisk = fake;
    emptyReads(99);
    const content = await ports.documents.read(qaNote, /^## Log$/m);
    expect(content.split('\n')).toContain('the result');
    emptyReads(0);
    ports.documents.folderOnDisk = away;
  });

  it('flow: a single cycle is finished, through empty reads', async () => {
    appendFileSync(join(fake, developerNote), '- 2000-01-01 00:00 — work written\n- 2000-01-01 00:00 — feedback written\n');
    emptyReads(2);
    expect(await finished(ports, spec, 'developer')).toBe(true);
  });

  it('flow: a cycle reopened after its feedback is not finished', async () => {
    await openNote(ports, spec, 'architect', 'hard', 'Architect');
    for (const line of ['work written', 'feedback written', 'work written']) {
      await noteLog(ports, notePath(spec.ticketFolder, 'architect'), line);
    }
    expect(await finished(ports, spec, 'architect')).toBe(false);
  });

  it('flow: a second qa round whose feedback comes last is finished', async () => {
    for (const line of [
      'work started: qa 1',
      'work written: qa 1',
      'feedback written: qa 1 red',
      'work started: qa 2',
      'work written: qa 2',
      'feedback written: qa 2 green',
    ]) {
      await noteLog(ports, qaNote, line);
    }
    expect(await finished(ports, spec, 'qa')).toBe(true);
  });

  it('flow: auto is refused on the default branch', async () => {
    ports.place.branch = 'main';
    await expect(setAuto(ports, spec, true)).rejects.toThrow('auto refused: main is the default branch');
    expect(lines(specPath).some((line) => line.startsWith('auto: '))).toBe(false);
    ports.place.branch = 'feature-x';
  });

  it('flow: auto on writes the spec and the index and keeps run', async () => {
    await setAuto(ports, spec, true);
    expect(lines(specPath)).toContain('auto: true');
    expect(lines(join(fake, spec.index))).toContain('auto: true');
    expect(lines(specPath)).toContain('mode: run');
    expect(spec.auto).toBe(true);
    expect(spec.mode).toBe('run');
  });

  it('flow: resolve reads auto from the frontmatter', async () => {
    spec = await resolveSpec(ports, 'ZZ-1');
    expect(spec.auto).toBe(true);
  });

  it('flow: a refused auto change leaves the spec as it was', async () => {
    copyFileSync(specPath, join(flow.folder, 'spec-before'));
    emptyReads(99);
    await expect(setAuto(ports, spec, false)).rejects.toThrow('lacks');
    emptyReads(0);
    expect(same(specPath, join(flow.folder, 'spec-before'))).toBe(true);
    expect(spec.auto).toBe(true);
  });

  it('flow: auto off removes the line and keeps run', async () => {
    await setAuto(ports, spec, false);
    expect(lines(specPath).some((line) => line.startsWith('auto: '))).toBe(false);
    expect(lines(join(fake, spec.index)).some((line) => line.startsWith('auto: '))).toBe(false);
    expect(lines(specPath)).toContain('mode: run');
    expect(spec.auto).toBe(false);
  });

  it('flow: auto: true in the spec body is not the switch', async () => {
    appendFileSync(specPath, 'auto: true\n');
    spec = await resolveSpec(ports, 'ZZ-1');
    expect(spec.auto).toBe(false);
    writeFileSync(specPath, readFileSync(specPath, 'utf8').replace(/auto: true\n$/, ''));
  });

  it("flow: auto answers lists the agent's answers by actor, not the owner's", async () => {
    await setSection(
      ports,
      notePath(spec.ticketFolder, 'architect'),
      'Clarify',
      'D1 which?\n**Answer:** assumed — auto, 2026-11-03\n\nD2 and?\n**Answer:** B, the owner, 2026-11-03\n',
    );
    expect(await autoAnswers(ports, spec)).toBe('architect: **Answer:** assumed — auto, 2026-11-03');
  });

  it('flow: the final review lands in the summary and blocks on the owner', async () => {
    await finalReview(ports, spec, '- D1 chosen by the agents\n');
    const summary = lines(join(fake, spec.ticketFolder, 'summary.md'));
    expect(summary).toContain('## Final review');
    expect(summary).toContain('- D1 chosen by the agents');
    expect(lines(specPath)).toContain('status: blocked');
    expect(lines(specPath)).toContain('step: qa');
    expect(lines(specPath).filter((line) => line !== '').at(-1)).toContain('final review');
  });

  it('flow: a second final review replaces the first', async () => {
    await finalReview(ports, spec, '- D1 again\n');
    const summary = readFileSync(join(fake, spec.ticketFolder, 'summary.md'), 'utf8');
    expect(summary.split('\n').filter((line) => line === '## Final review')).toHaveLength(1);
    expect(summary).not.toContain('chosen by the agents');
    expect(summary).toContain('D1 again');
  });

  describe('pull requests', () => {
    let keep: SpecFlowPorts['place'];
    const repo = (): string => join(flow.folder, 'repo');
    const readme = (): string => join(flow.specRoot, 'README.md');

    beforeAll(() => {
      keep = { ...ports.place };
      spawnSync('git', ['init', '-q', repo()]);
      spawnSync('git', ['-C', repo(), 'remote', 'add', 'origin', join(flow.folder, 'origin.git')]);
      ports.place.repo = repo();
      ports.place.repoName = 'repo';
      ports.place.branch = 'feature-x';
    });

    it('flow: no pull request without the hook line', async () => {
      writeFileSync(readme(), '');
      expect((await autoPrCheck(guardedTestGit(), ports.place)).ok).toBe(false);
    });

    it('flow: a pull request with the hook line, on a feature branch', async () => {
      writeFileSync(readme(), '## Project hook\n- **Auto PR:** yes\n');
      expect((await autoPrCheck(guardedTestGit(), ports.place)).ok).toBe(true);
    });

    it('flow: no pull request from the default branch', async () => {
      ports.place.branch = 'main';
      expect((await autoPrCheck(guardedTestGit(), ports.place)).ok).toBe(false);
    });

    it('flow: no pull request from a local-only repository', async () => {
      ports.place.branch = 'feature-x';
      mkdirSync(join(repo(), '.git', 'local-only'), { recursive: true });
      writeFileSync(join(repo(), '.git', 'local-only', 'pre-push'), '');
      expect((await autoPrCheck(guardedTestGit(), ports.place)).ok).toBe(false);
    });

    it('flow: no pull request without a remote', async () => {
      rmSync(join(repo(), '.git', 'local-only', 'pre-push'));
      spawnSync('git', ['-C', repo(), 'remote', 'remove', 'origin']);
      expect((await autoPrCheck(guardedTestGit(), ports.place)).ok).toBe(false);
      ports.place = keep;
    });
  });

  it('flow: a refused bump leaves the spec as it was', async () => {
    copyFileSync(specPath, join(flow.folder, 'spec-before'));
    emptyReads(99);
    await expect(bump(ports, spec, 'qa', 'doing', 'gate started')).rejects.toThrow('lacks');
    emptyReads(0);
    expect(same(specPath, join(flow.folder, 'spec-before'))).toBe(true);
  });

  it('flow: a bump writes the spec, the index and where it stands', async () => {
    await bump(ports, spec, 'qa', 'doing', 'gate started');
    const summary = lines(join(fake, spec.ticketFolder, 'summary.md'));
    expect(lines(specPath)).toContain('step: qa');
    expect(lines(join(fake, spec.index))).toContain('step: qa');
    expect(lines(join(fake, spec.index)).some((line) => line.endsWith(' — gate started'))).toBe(true);
    expect(summary.some((line) => line.startsWith('qa · doing — gate started'))).toBe(true);
    expect(summary).toContain('## Decisions');
  });

  it('flow: a bump after the summary is deleted still closes', async () => {
    rmSync(join(fake, spec.ticketFolder, 'summary.md'));
    await bump(ports, spec, 'done', 'done', 'closed');
    expect(lines(specPath)).toContain('status: done');
    expect(lines(join(fake, spec.index)).some((line) => line.endsWith(' — closed'))).toBe(true);
  });
});

describe('record', { timeout: PROCESS_TEST_MS }, () => {
  it('record: close deletes the summary, and the post-mortem entry and its ticks land in postmortem.md', async () => {
    const flow = scratchFlow();
    writeFileSync(join(flow.specRoot, 'ZZ-2-b.md'), SPEC_TEXT.replace('ZZ-1', 'ZZ-2'));
    const spec = await resolveSpec(flow.ports, 'ZZ-2');
    const folder = join(flow.vaultFolder, spec.ticketFolder);
    expect(existsSync(join(folder, 'summary.md'))).toBe(true);
    await deleteSummary(flow.ports, spec);
    expect(existsSync(join(folder, 'summary.md'))).toBe(false);
    const entry = '## 2026-12-03 — ZZ-2, analyst → qa\n\n### Proposed actions\n- [ ] A1 — `AGENT.md`: "one line"\n- [ ] A2 — skill: two\n';
    await appendPostmortem(flow.ports, spec, entry);
    await tickPostmortemAction(flow.ports, spec, 'A1', { written: 'AGENT.md' });
    await tickPostmortemAction(flow.ports, spec, 'A2', { refused: 'not now' });
    expect(readFileSync(join(folder, 'postmortem.md'), 'utf8')).toBe(
      '# ZZ-2 — post-mortems\n\n## 2026-12-03 — ZZ-2, analyst → qa\n\n### Proposed actions\n' +
        '- [x] A1 — `AGENT.md`: "one line" — written: AGENT.md\n' +
        '- [ ] A2 — skill: two — refused by the owner: "not now"\n',
    );
    await expect(tickPostmortemAction(flow.ports, spec, 'A1', { written: 'x' })).rejects.toThrow('no open action A1');
  });

  it('record: a paused row is any row whose last cell starts with ⏸, and its command follows final review: when it is there', () => {
    const table = [
      '| Behaviour | Where | Command | Result |',
      '|---|---|---|---|',
      '| deploys | cluster | `make deploy` | ⏸ final review: make deploy |',
      '| pays | cloud | `make gpu` | ⏸ owner starts the GPU |',
      '| pays again | cloud | `make gpu` | ⏸ owner starts the GPU |',
      '| pipes | laptop | `a \\| b` | ⏸ final review: a \\| b |',
      '| middle | ⏸ here | `x` | ✅ ran |',
    ].join('\n');
    expect(pausedRows(table).map((row) => row.command)).toEqual(['make deploy', 'owner starts the GPU', 'owner starts the GPU', 'a \\| b']);
    const rows = pausedRows(table);
    const written = withRowResults(table, rows.map((row, index) => ({ line: row.line, result: `✅ answer ${index + 1}` })));
    expect(written).toBe(
      markdownTable(
        ['Behaviour', 'Where', 'Command', 'Result'],
        [
          ['deploys', 'cluster', '`make deploy`', '✅ answer 1'],
          ['pays', 'cloud', '`make gpu`', '✅ answer 2'],
          ['pays again', 'cloud', '`make gpu`', '✅ answer 3'],
          ['pipes', 'laptop', '`a \\| b`', '✅ answer 4'],
          ['middle', '⏸ here', '`x`', '✅ ran'],
        ],
      ),
    );
  });

  it('markdown table: a row result keeps the gate table aligned and leaves the text around it', () => {
    const spec = ['## Plan', '', '| # | Result |', '|---|---|', '| G1 | ⏸ final review: make gpu |', '', '- 2026-12-05 — log'].join('\n');
    const [row] = pausedRows(spec);
    const written = withRowResults(spec, [{ line: row?.line ?? '', result: '✅ ran on the cluster' }]);
    expect(written).toBe(
      ['## Plan', '', markdownTable(['#', 'Result'], [['G1', '✅ ran on the cluster']]), '', '- 2026-12-05 — log'].join('\n'),
    );
  });

  it('markdown table: a row result aligns only the table it changes', () => {
    const other = ['| a | b |', '|---|---|', '| long cell | x |'];
    const spec = [...other, '', '| # | Result |', '|---|---|', '| G1 | ⏸ make gpu |'].join('\n');
    const [row] = pausedRows(spec);
    const written = withRowResults(spec, [{ line: row?.line ?? '', result: '✅ ran' }]);
    expect(written).toBe([...other, '', markdownTable(['#', 'Result'], [['G1', '✅ ran']])].join('\n'));
  });

  it('record: a tick in a postmortem.md with no dated entry heading is refused, and the file stays as it was', async () => {
    const flow = scratchFlow();
    writeFileSync(join(flow.specRoot, 'ZZ-2-b.md'), SPEC_TEXT.replace('ZZ-1', 'ZZ-2'));
    const spec = await resolveSpec(flow.ports, 'ZZ-2');
    await appendPostmortem(flow.ports, spec, '## Notes\n\n### Proposed actions\n- [ ] A1 — `AGENT.md`: "one"\n');
    const path = join(flow.vaultFolder, spec.ticketFolder, 'postmortem.md');
    const before = readFileSync(path, 'utf8');
    await expect(tickPostmortemAction(flow.ports, spec, 'A1', { written: 'AGENT.md' })).rejects.toThrow(
      `no post-mortem entry headed ## <date> — in ${spec.ticketFolder}/postmortem.md`,
    );
    expect(readFileSync(path, 'utf8')).toBe(before);
  });

  it('record: a tick reaches the last entry only, so the next post-mortem numbers its actions from A1 again', async () => {
    const flow = scratchFlow();
    writeFileSync(join(flow.specRoot, 'ZZ-2-b.md'), SPEC_TEXT.replace('ZZ-1', 'ZZ-2'));
    const spec = await resolveSpec(flow.ports, 'ZZ-2');
    await appendPostmortem(flow.ports, spec, '## 2026-12-03 — ZZ-2, analyst → qa\n\n### Proposed actions\n- [ ] A1 — `AGENT.md`: "one"\n- [ ] A2 — skill: two\n');
    await tickPostmortemAction(flow.ports, spec, 'A1', { written: 'AGENT.md' });
    await appendPostmortem(flow.ports, spec, '## 2026-12-05 — ZZ-2, qa again\n\n### Proposed actions\n- [ ] A1 — `AGENT.md`: "three"\n');
    await tickPostmortemAction(flow.ports, spec, 'A1', { left: 'AGENT.md is dirty' });
    await expect(tickPostmortemAction(flow.ports, spec, 'A2', { written: 'x' })).rejects.toThrow('no open action A2 in the last entry');
    const actions = readFileSync(join(flow.vaultFolder, spec.ticketFolder, 'postmortem.md'), 'utf8')
      .split('\n')
      .filter((line) => / A\d — /.test(line));
    expect(actions).toEqual([
      '- [x] A1 — `AGENT.md`: "one" — written: AGENT.md',
      '- [ ] A2 — skill: two',
      '- [ ] A1 — `AGENT.md`: "three" — left proposed: AGENT.md is dirty',
    ]);
  });
});

describe('record: the pull request', { timeout: PROCESS_TEST_MS }, () => {
  const folders: string[] = [];
  const text = { title: '- ZZ-1 A test', body: 'Spec ZZ-1' };

  afterAll(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  });

  function quietCommit(repo: string, message: string): void {
    const answer = spawnSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '--allow-empty', '-m', message], { env: { ...process.env, ...COMMIT_IDENTITY } });
    expect(answer.status).toBe(0);
  }

  function pullRequest(env: NodeJS.ProcessEnv, place: RepoPlace): Promise<string> {
    return openPullRequest(guardedTestGit(env), env, place, text);
  }

  function developRepo(): { place: RepoPlace; stand: GhStandIn; env: NodeJS.ProcessEnv } {
    const flow = scratchFlow();
    folders.push(flow.folder);
    const repo = join(flow.folder, 'repo');
    expect(spawnSync('git', ['init', '-q', '-b', 'develop', repo]).status).toBe(0);
    quietCommit(repo, 'first');
    writeFileSync(join(flow.specRoot, 'README.md'), '## Project hook\n- **Auto PR:** yes\n');
    const stand = ghStandIn(flow.folder, repo, repoViewJson('PRIVATE', 'develop'));
    return { place: { ...flow.ports.place, repo, repoName: 'repo', branch: 'develop', branchTag: 'develop' }, stand, env: { ...process.env, ...stand.env } };
  }

  it('record: the pull request refuses the default branch that gh names, and main and master, with no origin/HEAD', async () => {
    const { place, stand, env } = developRepo();
    expect((await gitIn(place.repo, ['symbolic-ref', 'refs/remotes/origin/HEAD'])).code).not.toBe(0);
    expect(await pullRequest(env, place)).toBe(
      'no pull request: develop is the default branch of acme/print-date, or main or master: it is not pushed',
    );
    for (const branch of ['main', 'master']) {
      expect(await pullRequest(env, { ...place, branch })).toMatch(new RegExp(`^no pull request: ${branch} is the default branch`));
    }
    expect(readFileSync(stand.log, 'utf8')).not.toContain('pr create');
    expect((await gitIn(stand.remote, ['for-each-ref'])).stdout).toBe('');
  });

  it('record: the pull request refuses an origin whose URL names no repository', async () => {
    const { place, stand, env } = developRepo();
    spawnSync('git', ['-C', place.repo, 'remote', 'set-url', 'origin', '/nowhere']);
    expect(await pullRequest(env, { ...place, branch: 'feature-x' })).toBe(
      "no pull request: origin's URL '/nowhere' names no repository that gh can read",
    );
    expect(readFileSync(stand.log, 'utf8')).toBe('');
  });

  it('record: the pull request refuses a repository view that names no default branch', async () => {
    const { place, stand, env } = developRepo();
    expect(await pullRequest({ ...env, GH_VIEW: repoViewJson('PRIVATE', '') }, { ...place, branch: 'feature-x' })).toBe(
      'no pull request: gh repo view acme/print-date --json visibility,defaultBranchRef named no default branch: feature-x is not pushed',
    );
    expect(readFileSync(stand.log, 'utf8')).not.toContain('pr create');
    expect((await gitIn(stand.remote, ['for-each-ref'])).stdout).toBe('');
  });

  it('record: the pull request refuses an origin that pushes to another URL than the one gh reads', async () => {
    const { place, stand, env } = developRepo();
    const other = join(dirname(stand.remote), 'other.git');
    spawnSync('git', ['init', '-q', '--bare', other]);
    spawnSync('git', ['-C', place.repo, 'checkout', '-q', '-b', 'feature-x']);
    quietCommit(place.repo, 'work');
    spawnSync('git', ['-C', place.repo, 'config', 'remote.origin.pushurl', other]);
    expect(await pullRequest(env, { ...place, branch: 'feature-x' })).toBe(
      `no pull request: origin pushes to '${other}', which is not acme/print-date that gh reads: feature-x is not pushed`,
    );
    expect(readFileSync(stand.log, 'utf8')).toBe('');
    expect((await gitIn(other, ['for-each-ref'])).stdout).toBe('');
  });

  it('record: the pull request refuses an origin that an insteadOf rule sends to another repository', async () => {
    const { place, stand, env } = developRepo();
    spawnSync('git', ['-C', place.repo, 'checkout', '-q', '-b', 'feature-x']);
    quietCommit(place.repo, 'work');
    spawnSync('git', ['-C', place.repo, 'config', 'url.git@github.com:acme/public.git.insteadOf', 'git@github.com:acme/print-date.git']);
    expect(await pullRequest(env, { ...place, branch: 'feature-x' })).toBe(
      "no pull request: origin pushes to 'git@github.com:acme/public.git', which is not acme/print-date that gh reads: feature-x is not pushed",
    );
    expect(readFileSync(stand.log, 'utf8')).toBe('');
    expect((await gitIn(stand.remote, ['for-each-ref'])).stdout).toBe('');
  });

  it('record: the pull request logs the open pull request of the branch and creates no second one', async () => {
    const { place, stand, env } = developRepo();
    spawnSync('git', ['-C', place.repo, 'checkout', '-q', '-b', 'feature-x']);
    quietCommit(place.repo, 'work');
    expect(await pullRequest({ ...env, GH_PRS: '[{"url":"https://example.invalid/pull/3"}]' }, { ...place, branch: 'feature-x' })).toBe('pull request: https://example.invalid/pull/3, already open');
    expect(readFileSync(stand.log, 'utf8')).not.toContain('pr create');
  });

  it("record: the pull request pushes the branch by its full ref and passes origin's repository to both gh calls", async () => {
    const { place, stand, env } = developRepo();
    spawnSync('git', ['-C', place.repo, 'checkout', '-q', '-b', 'feature-x']);
    quietCommit(place.repo, 'work');
    spawnSync('git', ['-C', place.repo, 'tag', 'feature-x', 'develop']);
    expect(await pullRequest(env, { ...place, branch: 'feature-x' })).toBe('pull request: https://example.invalid/pull/7');
    expect(readFileSync(stand.log, 'utf8').split('\n').map((line) => line.split(' | ')[1] ?? '')).toEqual([
      'repo view acme/print-date --json visibility,defaultBranchRef',
      'pr list --head feature-x --repo acme/print-date --json url',
      'pr create --repo acme/print-date --head feature-x --title - ZZ-1 A test --body Spec ZZ-1',
      '',
    ]);
    expect((await gitIn(stand.remote, ['for-each-ref', '--format=%(refname)'])).stdout).toBe('refs/heads/feature-x');
  });
});
