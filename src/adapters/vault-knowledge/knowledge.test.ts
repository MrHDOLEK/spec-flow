import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SpecFlowPorts } from '../../processes/spec-flow/io/index.ts';
import { type ScratchFlow, scratchFlow } from '../../flow-record/scratch-flow.fixture.ts';
import { FOLDER_VAULT_SWITCHES, setEmptyReads } from '../notes-folder/folder-vault.fixture.ts';
import { knowledgeNameFault, knowledgeOpenRefusal, knowledgeTopics } from './knowledge-names.ts';
import { type KnowledgeTicket, knowledge, knowledgeWrite } from './knowledge-pages.ts';
import { SpawnedGit } from '../../lib/git-commands/index.ts';
import { programGroups } from '../../lib/spawned-programs/index.ts';
import { GitVersionHistory, GuardedGit } from '../version-history/index.ts';

function testGit(dir: string, ...args: string[]): void {
  spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.hooksPath=/dev/null', ...args]);
}

function pageFile(id: string, ...topics: string[]): string {
  return (
    `---\nid: ${id}\ntitle: A page\ndate: 2026-11-04\ntopics:\n` +
    topics.map((topic) => `  - "[[${topic}]]"\n`).join('') +
    `---\n\n# ${id}\n\n## What was done\nIt ran.\n\n## Decisions\n- none\n\n## Open\n- none\n\n[[Tickets/${id}-a/_index|notes]]\n`
  );
}

function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

describe('flow: the knowledge pages', () => {
  let flow: ScratchFlow;
  let ports: SpecFlowPorts;
  let fake: string;
  let pages: string;
  let main: string;
  let ticket: KnowledgeTicket;
  let page: string;
  const sw = (name: string): string => join(fake, name);
  const on = (name: string, text = ''): void => writeFileSync(sw(name), text);
  const off = (name: string): void => rmSync(sw(name));
  const vaultFiles = (): string => {
    const walk = (folder: string): string[] =>
      namesIn(folder).flatMap((entry) => {
        const path = join(folder, entry);
        return existsSync(path) && readdirSync(folder, { withFileTypes: true }).find((d) => d.name === entry)?.isDirectory()
          ? walk(path)
          : [relative(fake, path)];
      });
    return walk(join(fake, 'Knowledge')).sort().join('\n');
  };
  const topicNote = (name: string): void => {
    mkdirSync(join(fake, 'Knowledge', 'Topics'), { recursive: true });
    writeFileSync(join(fake, 'Knowledge', 'Topics', `${name}.md`), '#topic\n');
  };
  const putPage = (id: string, repo: string, ...topics: string[]): void => {
    writeFileSync(
      join(pages, `${id}.md`),
      `---\nid: ${id}\ntitle: A page\nrepo: "[[${repo}]]"\ndate: 2026-11-04\ntopics:\n` +
        topics.map((topic) => `  - "[[${topic}]]"\n`).join('') +
        '---\n\nIt ran.\n',
    );
  };
  const write = () => knowledgeWrite(ports, page, ticket);
  const programs = programGroups();

  beforeAll(() => {
    flow = scratchFlow();
    ports = flow.ports;
    ports.history = new GitVersionHistory(new GuardedGit(new SpawnedGit(programs, process.env), process.env));
    fake = flow.vaultFolder;
    pages = join(fake, 'Knowledge', 'Tickets');
    main = join(flow.folder, 'wt', 'app');
    mkdirSync(join(flow.folder, 'wt'));
    spawnSync('git', ['init', '-q', '-b', 'main', main]);
    testGit(main, 'commit', '-q', '--allow-empty', '-m', 'chore: init');
    mkdirSync(pages, { recursive: true });
    setEmptyReads(fake, 0);
    writeFileSync(join(pages, 'ZZ-5.md'), '---\nid: ZZ-5\n---\nthe needle is here\n');
    topicNote('Needle');
    writeFileSync(join(fake, 'Knowledge', 'Topics', 'Needle.md'), 'needle in a topic, not on a page\n');
  });

  afterAll(() => programs.endAll(0));

  it('flow: knowledge finds a page', async () => {
    expect(await knowledge(ports, 'needle')).toEqual({ code: 0, text: 'Knowledge/Tickets/ZZ-5.md' });
  });

  it('flow: knowledge says no page', async () => {
    expect(await knowledge(ports, 'zzqq')).toEqual({ code: 1, text: 'no page for zzqq' });
  });

  it('flow: knowledge tells a silent vault from no page', async () => {
    on(FOLDER_VAULT_SWITCHES.searchSilent);
    const silent = await knowledge(ports, 'needle');
    off(FOLDER_VAULT_SWITCHES.searchSilent);
    on(FOLDER_VAULT_SWITCHES.controlFindsNothing);
    const noControl = await knowledge(ports, 'zzqq');
    off(FOLDER_VAULT_SWITCHES.controlFindsNothing);
    expect(silent).toEqual({ code: 2, text: 'the vault did not answer' });
    expect(noControl).toEqual({ code: 2, text: 'the vault did not answer' });
    rmSync(join(fake, 'Knowledge'), { recursive: true });
    ticket = undefined;
    ports.place.repo = main;
  });

  it('flow: a page holds its fields and sections', async () => {
    page = pageFile('ZZ-6', 'Fresh');
    const answer = await write();
    const text = readFileSync(join(pages, 'ZZ-6.md'), 'utf8').split('\n');
    expect(answer.code).toBe(0);
    expect(text.filter((line) => /^(id|title|repo|date|topics):/.test(line))).toHaveLength(5);
    expect(text.filter((line) => /^## (What was done|Decisions|Open)$/.test(line))).toHaveLength(3);
    expect(text).toContain('repo: "[[app]]"');
  });

  it('flow: a new topic adds its note', () => {
    expect(readFileSync(join(fake, 'Knowledge', 'Topics', 'Fresh.md'), 'utf8').split('\n')).toContain('#topic');
  });

  it('flow: a first page in a repository adds its note', () => {
    expect(readFileSync(join(fake, 'Knowledge', 'Repos', 'app.md'), 'utf8').split('\n')).toContain('#repo');
  });

  it('flow: a rerun keeps an existing page', async () => {
    writeFileSync(join(pages, 'ZZ-6.md'), `${readFileSync(join(pages, 'ZZ-6.md'), 'utf8')}owner-edit-marker\n`);
    const kept = readFileSync(join(pages, 'ZZ-6.md'), 'utf8');
    rmSync(join(fake, 'Knowledge', 'Topics', 'Fresh.md'));
    page = pageFile('ZZ-6', 'Other');
    const answer = await write();
    expect(answer.code).toBe(0);
    expect(readFileSync(join(pages, 'ZZ-6.md'), 'utf8')).toBe(kept);
    expect(namesIn(pages)).not.toContain('ZZ-6 1.md');
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).toContain('Fresh.md');
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('Other.md');
  });

  it('flow: an existing topic adds no note', async () => {
    topicNote('Ctrl-C');
    const before = namesIn(join(fake, 'Knowledge', 'Topics')).length;
    page = pageFile('ZZ-7', 'Ctrl-C');
    expect((await write()).code).toBe(0);
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).toHaveLength(before);
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('Ctrl-C 1.md');
  });

  it('flow: a page missing a section is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-8', 'Topic')
      .split('\n')
      .filter((line) => line !== '## Open')
      .join('\n');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('## Open');
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a page without its ticket link is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-8', 'Topic')
      .split('\n')
      .filter((line) => !line.includes('Tickets/ZZ-8-'))
      .join('\n');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('link');
    expect(vaultFiles()).toBe(before);
  });

  it('flow: an illegal topic name is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-8', 'a"b');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('a"b');
    expect(vaultFiles()).toBe(before);
  });

  it("flow: topic and repository names follow the contract's rule", () => {
    for (const name of ['C++', 'Node.js', 'CI tools', 'a-b_c']) expect(knowledgeNameFault(name, [])).toBe('');
    for (const name of ['C#', 'CI/CD', 'a:b', 'Język', '-a', 'a.']) expect(knowledgeNameFault(name, [])).not.toBe('');
  });

  it('flow: a topic in another case is refused', async () => {
    topicNote('Secrets');
    const before = vaultFiles();
    page = pageFile('ZZ-8', 'secrets');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('Secrets');
    expect(vaultFiles()).toBe(before);
  });

  it("flow: a worktree's page names the main repository", async () => {
    testGit(main, 'worktree', 'add', '-q', '-b', 'kn-wt', `${main}-kn`);
    ports.place.repo = `${main}-kn`;
    page = pageFile('ZZ-9', 'Ctrl-C');
    const answer = await write();
    ports.place.repo = main;
    expect(answer.code).toBe(0);
    expect(readFileSync(join(pages, 'ZZ-9.md'), 'utf8').split('\n')).toContain('repo: "[[app]]"');
  });

  it('flow: a dropped page write returns 1', async () => {
    on(FOLDER_VAULT_SWITCHES.dropCreate, 'Knowledge/Tickets/ZZ-10');
    page = pageFile('ZZ-10', 'Ctrl-C');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.dropCreate);
    expect(answer.code).toBe(1);
    expect(existsSync(join(pages, 'ZZ-10.md'))).toBe(false);
    expect(answer.text).toContain('ZZ-10');
  });

  it('flow: a silent file list still writes the page and returns 0', async () => {
    on(FOLDER_VAULT_SWITCHES.filesSilent);
    page = pageFile('ZZ-11', 'Ctrl-C');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.filesSilent);
    expect(answer).toEqual({ code: 0, text: '' });
    expect(existsSync(join(pages, 'ZZ-11.md'))).toBe(true);
  });

  it('flow: a silent vault lists no topics', async () => {
    on(FOLDER_VAULT_SWITCHES.filesSilent);
    const topics = await knowledgeTopics(ports);
    off(FOLDER_VAULT_SWITCHES.filesSilent);
    expect(topics).toEqual([]);
  });

  it('flow: the topics are the names of the topic notes', async () => {
    const topics = await knowledgeTopics(ports);
    expect(topics).toContain('Ctrl-C');
    expect(topics.some((name) => name.includes('.md'))).toBe(false);
  });

  it('flow: a silent vault writes no page', async () => {
    setEmptyReads(fake, 99);
    page = pageFile('ZZ-12', 'Ctrl-C');
    const answer = await write();
    setEmptyReads(fake, 0);
    expect(answer.code).toBe(1);
    expect(existsSync(join(pages, 'ZZ-12.md'))).toBe(false);
    expect(answer.text).toContain('page not written');
    rmSync(join(fake, 'Knowledge'), { recursive: true });
    mkdirSync(pages, { recursive: true });
  });

  it("flow: a kept page's illegal topic adds no note", async () => {
    putPage('AA-5', 'alpha', 'a"b', 'Secrets');
    topicNote('Secrets');
    page = pageFile('AA-5', 'Secrets');
    const answer = await write();
    expect(answer).toEqual({ code: 0, text: '' });
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('a"b.md');
  });

  it("flow: a kept page's illegal repository adds no note", async () => {
    rmSync(join(pages, 'AA-5.md'));
    putPage('AA-6', 'a"b', 'Secrets');
    page = pageFile('AA-6', 'Secrets');
    const answer = await write();
    expect(answer).toEqual({ code: 0, text: '' });
    expect(namesIn(join(fake, 'Knowledge', 'Repos'))).not.toContain('a"b.md');
    rmSync(join(pages, 'AA-6.md'));
  });

  it("flow: knowledge prints the vault's error and exits 2", async () => {
    on(FOLDER_VAULT_SWITCHES.searchError);
    const answer = await knowledge(ports, 'needle');
    off(FOLDER_VAULT_SWITCHES.searchError);
    expect(answer).toEqual({ code: 2, text: 'Error: Missing required parameter: query' });
  });

  it('flow: an error from the vault writes no page', async () => {
    on(FOLDER_VAULT_SWITCHES.readError);
    const before = vaultFiles();
    page = pageFile('ZZ-30', 'Secrets');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.readError);
    expect(answer.code).toBe(1);
    expect(vaultFiles()).toBe(before);
    expect(answer.text).toContain('page not written');
  });

  it('flow: a page missing a field is refused', async () => {
    const before = vaultFiles();
    const said: string[] = [];
    for (const field of ['title', 'date']) {
      page = pageFile('ZZ-31', 'Secrets')
        .split('\n')
        .filter((line) => !line.startsWith(`${field}:`))
        .join('\n');
      said.push((await write()).text);
    }
    page = pageFile('ZZ-31');
    said.push((await write()).text);
    expect(said[0]).toMatch(/page refused:.* title/);
    expect(said[1]).toMatch(/page refused:.* date/);
    expect(said[2]).toMatch(/page refused:.* topics/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: an id that is no ticket id is refused', async () => {
    const before = vaultFiles();
    page = pageFile('zz-32', 'Secrets');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*zz-32/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a page for another ticket is refused', async () => {
    const before = vaultFiles();
    ticket = { id: 'ZZ-33', ticketFolder: 'Tickets/ZZ-33-right' };
    page = pageFile('ZZ-34', 'Secrets');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*ZZ-34/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a link to another folder of the ticket is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-33', 'Secrets');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*Tickets\/ZZ-33-right/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a link that is not the last line is refused', async () => {
    const before = vaultFiles();
    page = `${page.replace('Tickets/ZZ-33-a', 'Tickets/ZZ-33-right')}A line after the link.\n`;
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*last line/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a page of the ticket being closed is written', async () => {
    page = page.replace('A line after the link.\n', '');
    expect((await write()).code).toBe(0);
    expect(existsSync(join(pages, 'ZZ-33.md'))).toBe(true);
    rmSync(join(pages, 'ZZ-33.md'));
  });

  it('flow: a ticket id that cannot name a page stops the close', async () => {
    ticket = { id: '2F-1', ticketFolder: '' };
    const before = vaultFiles();
    page = pageFile('2F-1', 'Secrets');
    const answer = await write();
    ticket = undefined;
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page not written:.*2F-1/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a repository name that cannot be a note stops the close', async () => {
    const dotfiles = join(flow.folder, 'dot', '.dotfiles');
    mkdirSync(join(flow.folder, 'dot'));
    spawnSync('git', ['init', '-q', dotfiles]);
    ports.place.repo = dotfiles;
    page = pageFile('ZZ-35', 'Secrets');
    const first = await write();
    ports.place.repo = main;
    renameSync(join(fake, 'Knowledge', 'Repos', 'app.md'), join(fake, 'Knowledge', 'Repos', 'APP.md'));
    const second = await write();
    renameSync(join(fake, 'Knowledge', 'Repos', 'APP.md'), join(fake, 'Knowledge', 'Repos', 'app.md'));
    expect(first.code).toBe(1);
    expect(first.text).toMatch(/page not written: repository:.*\.dotfiles/);
    expect(second.code).toBe(1);
    expect(second.text).toMatch(/page not written: repository:.*APP.*rename that note/);
    expect(existsSync(join(pages, 'ZZ-35.md'))).toBe(false);
  });

  it('flow: no git repository stops the close', async () => {
    mkdirSync(join(flow.folder, 'not-git'));
    ports.place.repo = join(flow.folder, 'not-git');
    const answer = await write();
    ports.place.repo = main;
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page not written:.*no git repository.*git init/);
    expect(existsSync(join(pages, 'ZZ-35.md'))).toBe(false);
  });

  it("flow: a kept page's topic in another case adds no note", async () => {
    putPage('ZZ-36', 'app', 'secrets');
    page = pageFile('ZZ-36', 'Secrets');
    const answer = await write();
    expect(answer.code).toBe(0);
    expect(answer.text).toMatch(/no note added:.*Secrets/);
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('secrets 1.md');
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('secrets.md');
    rmSync(join(pages, 'ZZ-36.md'));
  });

  it('flow: a lost topic note stops the close, and names the note', async () => {
    on(FOLDER_VAULT_SWITCHES.dropCreate, 'Knowledge/Topics/Lost');
    page = pageFile('ZZ-37', 'Lost');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.dropCreate);
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('note not written: Knowledge/Topics/Lost.md');
    expect(existsSync(join(pages, 'ZZ-37.md'))).toBe(true);
  });

  it('flow: a lost repository note stops the close, and names the note', async () => {
    rmSync(join(fake, 'Knowledge', 'Repos', 'app.md'));
    on(FOLDER_VAULT_SWITCHES.dropCreate, 'Knowledge/Repos/app');
    page = pageFile('ZZ-38', 'Secrets');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.dropCreate);
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('note not written: Knowledge/Repos/app.md');
    expect(existsSync(join(pages, 'ZZ-38.md'))).toBe(true);
  });

  it('flow: a topic in another case on a silent list leaves no stray note', async () => {
    const away = ports.documents.folderOnDisk;
    ports.documents.folderOnDisk = fake;
    on(FOLDER_VAULT_SWITCHES.filesSilent);
    page = pageFile('ZZ-39', 'secrets');
    const answer = await write();
    off(FOLDER_VAULT_SWITCHES.filesSilent);
    ports.documents.folderOnDisk = away;
    expect(answer.code).toBe(1);
    expect(answer.text).toContain('note not written: Knowledge/Topics/secrets.md');
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).not.toContain('secrets 1.md');
    expect(namesIn(join(fake, 'Knowledge', 'Topics'))).toContain('Secrets.md');
  });

  it('flow: an id line that is not the plain form is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-40', 'Secrets').replace('id: ZZ-40\n', 'id: "ZZ-40"\n');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*id: ZZ-40/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a wrong repo in the file becomes the real repository', async () => {
    page = pageFile('ZZ-41', 'Secrets').replace(/^(title:.*)$/m, '$1\nrepo: "[[wrong]]"');
    expect((await write()).code).toBe(0);
    const text = readFileSync(join(pages, 'ZZ-41.md'), 'utf8').split('\n');
    expect(text.filter((line) => line.startsWith('repo:'))).toHaveLength(1);
    expect(text).toContain('repo: "[[app]]"');
    expect(namesIn(join(fake, 'Knowledge', 'Repos'))).not.toContain('wrong.md');
  });

  it('flow: an empty topic list is refused', async () => {
    const before = vaultFiles();
    page = pageFile('ZZ-42').replace(/^topics:$/m, 'topics: []');
    const answer = await write();
    expect(answer.code).toBe(1);
    expect(answer.text).toMatch(/page refused:.*no topics/);
    expect(vaultFiles()).toBe(before);
  });

  it('flow: a spec opens only where its page could be written', async () => {
    const prefix = await knowledgeOpenRefusal(ports, 'K8-1');
    const fine = await knowledgeOpenRefusal(ports, 'ZZ-50');
    ports.place.repo = join(flow.folder, 'dot', '.dotfiles');
    const dotfiles = await knowledgeOpenRefusal(ports, 'ZZ-50');
    ports.place.repo = join(flow.folder, 'not-git');
    const notGit = await knowledgeOpenRefusal(ports, 'ZZ-50');
    ports.place.repo = main;
    expect(prefix).toMatch(/K8-1.*ID prefix/);
    expect(fine).toBe('');
    expect(dotfiles).toMatch(/\.dotfiles.*local folder/);
    expect(notGit).toBe('');
  });
});
