import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { folderVault } from '../adapters/notes-folder/folder-vault.fixture.ts';
import { filesUnder, replaceFile } from '../adapters/notes-folder/index.ts';
import { NotesIndex } from '../adapters/notes-search-index/index.ts';
import { knowledgeWrite } from '../adapters/vault-knowledge/index.ts';
import { MemoryVersionHistory } from '../core/process-engine/io/version-history.fixture.ts';
import { MemoryTextFiles } from '../lib/text-files/text-files.fixture.ts';
import { exportNotes, importNotes } from '../machine-upkeep/notes-maintenance/index.ts';
import { alignFileTables, boardInit, boardRebuild, bump, moveCard, setSection } from '../processes/spec-flow/io/index.ts';
import type { Spec } from '../processes/spec-flow/values/index.ts';
import { type ScratchFlow, scratchFlow } from './scratch-flow.fixture.ts';

const CORPUS_BOARD = [
  '---',
  'kanban-plugin: basic',
  '---',
  '',
  '## Backlog',
  '',
  '- [ ] [[Tickets/ZZ-2-old-card/_index|ZZ-2 · An old card]]',
  '',
  '',
  '## Developer',
  '',
  '## QA',
  '',
  '- [ ] [[Tickets/ZZ-9-kept/_index|ZZ-9 · Kept]]',
  '',
  '## Done',
  '',
].join('\n');

function specText(id: string, title: string, step: string, status: string): string {
  return `---\nid: ${id}\ntitle: ${title}\nstep: ${step}\nstatus: ${status}\nbranch: main\nrepo: x\nupdated: 2000-01-01\ntags: []\n---\n<!-- spec-card -->\n\n## Log\n`;
}

const CORPUS_SPECS: readonly [string, string][] = [
  ['ZZ-10-tenth.md', specText('ZZ-10', 'Tenth', 'developer', 'doing')],
  ['ZZ-2-old-card.md', specText('ZZ-2', 'An old card', 'developer', 'doing')],
  ['ZZ-3-third.md', specText('ZZ-3', 'Third', 'analyst', 'todo')],
  ['ZZ-4-fourth.md', specText('ZZ-4', 'Fourth', 'qa', 'done')],
];

const CORPUS_SPEC: Spec = {
  id: 'ZZ-1',
  title: 'A test',
  name: 'ZZ-1-a-test',
  path: '',
  extra: '',
  index: 'Tickets/ZZ-1-a-test/_index.md',
  ticketFolder: 'Tickets/ZZ-1-a-test',
  mode: '',
  auto: false,
};

const CORPUS_INDEX = '---\nid: ZZ-1\nstep: analyst\nstatus: doing\nupdated: 2000-01-01\ntags: []\n---\n`#spec/ZZ-1` · `#step/analyst` · notes\n\n## Log\n';

const CORPUS_SUMMARY = '---\nid: ZZ-1\n---\n# ZZ-1\n\n## Why\n\nA reason.\n\n## Where it stands\n\nanalyst · doing — opened\n\n## Decisions\n';

const CORPUS_NOTE = '---\nid: ZZ-1\nactor: qa\n---\n# QA\n\n## Work\n\nOld work.\n\n## Clarify\n\nNothing yet.\n\n## Log\n\n- 2026-12-01 09:00 — opened\n';

const CORPUS_KNOWLEDGE_SOURCE =
  '---\nid: ZZ-1\ntitle: A page\ndate: 2026-11-04\ntopics:\n  - "[[flow]]"\n  - "[[boards]]"\n---\n\n# ZZ-1\n\n## What was done\nIt ran.\n\n## Decisions\n- none\n\n## Open\n- none\n\n[[Tickets/ZZ-1-a-test/_index|notes]]\n\n';

const CORPUS_NOTES: readonly [string, string][] = [
  ['Tickets/ZZ-6-on-the-folder/01-analyst.md', '---\nid: ZZ-6\n---\n## Log\n- opened\n\n\n'],
  ['Tickets/ZZ-6-on-the-folder/_index.md', '---\nid: ZZ-6\n---\n## Log\n'],
  ['Knowledge/Tickets/ZZ-6.md', '---\nid: ZZ-6\n---\n# ZZ-6\n'],
  ['Boards/Pipeline.md', '## Backlog\n'],
];

const CORPUS_TABLES = '# Tables\n\n| a | bb |\n|---|---|\n| ccc | d |\n\nText between.\n\n| wide | x |\n|:-|-:|\n| ż | long cell |\n';

const CORPUS_LINKED_NOTE: [string, string] = [
  'Tickets/ZZ-6-on-the-folder/04-developer.md',
  '---\nid: ZZ-6\n---\n# Developer\n\n## Work\n\nThe gate runs, see [[ZZ-5]] and [[Tickets/ZZ-6-on-the-folder/_index|notes]].\n\n## Log\n',
];

function filesWithText(root: string): string {
  const walk = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('.'))
      .flatMap((entry) =>
      entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)],
    );
  return walk(root)
    .map((path) => relative(root, path))
    .sort()
    .map((path) => `== ${path}\n${readFileSync(join(root, path), 'utf8')}`)
    .join('\n');
}

function putFiles(root: string, files: readonly [string, string][]): void {
  for (const [path, text] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function corpusFlow(): ScratchFlow & { spec: Spec } {
  const flow = scratchFlow({ board: CORPUS_BOARD });
  putFiles(flow.specRoot, CORPUS_SPECS);
  const specPath = join(flow.specRoot, 'ZZ-1-a-test.md');
  writeFileSync(specPath, specText('ZZ-1', 'A test', 'analyst', 'doing'));
  putFiles(flow.vaultFolder, [
    [CORPUS_SPEC.index, CORPUS_INDEX],
    [`${CORPUS_SPEC.ticketFolder}/summary.md`, CORPUS_SUMMARY],
    [`${CORPUS_SPEC.ticketFolder}/06-qa.md`, CORPUS_NOTE],
  ]);
  flow.ports.history = new MemoryVersionHistory('/corpus/app');
  flow.ports.place = { ...flow.ports.place, repo: '/corpus/app' };
  return { ...flow, spec: { ...CORPUS_SPEC, path: specPath } };
}

function scratchFolder(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-corpus-')));
}

describe('pipeline corpus', () => {
  it('board sync gives the board and the counts of today', async () => {
    const flow = corpusFlow();

    const counts = await boardRebuild(flow.ports);

    expect(`${counts}\n${filesWithText(join(flow.vaultFolder, 'Boards'))}`).toMatchInlineSnapshot(`
      "Backlog 1 · Developer 2 · QA 1 · Done 1 · 
      == Pipeline.md
      ---
      kanban-plugin: basic
      ---

      ## Backlog

      - [ ] [[Tickets/ZZ-3-third/_index|ZZ-3 · Third]]

      ## Developer

      - [ ] [[Tickets/ZZ-10-tenth/_index|ZZ-10 · Tenth]]

      - [ ] [[Tickets/ZZ-2-old-card/_index|ZZ-2 · An old card]]

      ## QA

      - [ ] [[Tickets/ZZ-9-kept/_index|ZZ-9 · Kept]]

      ## Done

      - [x] [[Tickets/ZZ-4-fourth/_index|ZZ-4 · Fourth]]
      "
    `);
  });

  it('card move gives the board of today', async () => {
    const flow = corpusFlow();

    await moveCard(flow.ports, flow.spec, 'QA');
    await moveCard(flow.ports, { id: 'ZZ-9', title: 'Kept', ticketFolder: 'Tickets/ZZ-9-kept' }, 'Done', 'x');

    expect(filesWithText(join(flow.vaultFolder, 'Boards'))).toMatchInlineSnapshot(`
      "== Pipeline.md
      ---
      kanban-plugin: basic
      ---

      ## Backlog

      - [ ] [[Tickets/ZZ-2-old-card/_index|ZZ-2 · An old card]]

      ## Developer

      ## QA

      - [ ] [[Tickets/ZZ-1-a-test/_index|ZZ-1 · A test]]

      ## Done

      - [x] [[Tickets/ZZ-9-kept/_index|ZZ-9 · Kept]]
      "
    `);
  });

  it('step progress gives the spec file, the index and the summary of today', async () => {
    const flow = corpusFlow();
    const recorded: string[] = [];

    await bump(flow.ports, flow.spec, 'qa', 'doing', 'gate started', async (line) => {
      recorded.push(line);
    });

    expect(`${recorded.join('\n')}\n== spec\n${readFileSync(flow.spec.path, 'utf8')}\n${filesWithText(join(flow.vaultFolder, 'Tickets'))}`).toMatchInlineSnapshot(`
      "- 2026-12-03 10:00 — gate started
      == spec
      ---
      id: ZZ-1
      title: A test
      step: qa
      status: doing
      branch: main
      repo: x
      updated: 2026-12-03
      tags: [spec/ZZ-1, step/qa, branch/main, status/doing]
      ---
      <!-- spec-card -->

      ## Log
      - 2026-12-03 10:00 — gate started

      == ZZ-1-a-test/06-qa.md
      ---
      id: ZZ-1
      actor: qa
      ---
      # QA

      ## Work

      Old work.

      ## Clarify

      Nothing yet.

      ## Log

      - 2026-12-01 09:00 — opened

      == ZZ-1-a-test/_index.md
      ---
      id: ZZ-1
      step: qa
      status: doing
      updated: 2026-12-03
      tags: [spec/ZZ-1, step/qa, branch/main, status/doing]
      ---
      \`#spec/ZZ-1\` · \`#step/qa\` · notes

      ## Log
      - 2026-12-03 10:00 — gate started

      == ZZ-1-a-test/summary.md
      ---
      id: ZZ-1
      ---
      # ZZ-1

      ## Why

      A reason.

      ## Where it stands

      qa · doing — gate started (2026-12-03 10:00)

      ## Decisions
      "
    `);
  });

  it('section write gives the note of today', async () => {
    const flow = corpusFlow();

    await setSection(flow.ports, `${CORPUS_SPEC.ticketFolder}/06-qa.md`, 'Work', 'The gate ran.\n\n| a | bb |\n|---|---|\n| ccc | d |');

    expect(readFileSync(join(flow.vaultFolder, CORPUS_SPEC.ticketFolder, '06-qa.md'), 'utf8')).toMatchInlineSnapshot(`
      "---
      id: ZZ-1
      actor: qa
      ---
      # QA

      ## Work

      The gate ran.

      | a   | bb  |
      | --- | --- |
      | ccc | d   |

      ## Clarify

      Nothing yet.

      ## Log

      - 2026-12-01 09:00 — opened
      "
    `);
  });

  it('knowledge pages give the answer and the pages of today', async () => {
    const flow = corpusFlow();
    putFiles(flow.vaultFolder, [['Knowledge/Topics/flow.md', '#topic\n']]);

    const answer = await knowledgeWrite(flow.ports, CORPUS_KNOWLEDGE_SOURCE, { id: 'ZZ-1', ticketFolder: CORPUS_SPEC.ticketFolder });

    expect(`${JSON.stringify(answer)}\n${filesWithText(join(flow.vaultFolder, 'Knowledge'))}`).toMatchInlineSnapshot(`
      "{"code":0,"text":""}
      == Repos/app.md
      #repo

      == Tickets/ZZ-1.md
      ---
      id: ZZ-1
      title: A page
      repo: "[[app]]"
      date: 2026-11-04
      topics:
        - "[[flow]]"
        - "[[boards]]"
      ---

      # ZZ-1

      ## What was done
      It ran.

      ## Decisions
      - none

      ## Open
      - none

      [[Tickets/ZZ-1-a-test/_index|notes]]

      == Topics/boards.md
      #topic

      == Topics/flow.md
      #topic
      "
    `);
  });

  it('notes export gives the files of today', async () => {
    const vault = scratchFolder();
    const target = scratchFolder();
    putFiles(vault, CORPUS_NOTES);

    const written = await exportNotes(folderVault(vault), { filesUnder, replaceFile }, target);

    expect(`${written.join('\n')}\n${filesWithText(target)}`).toMatchInlineSnapshot(`
      "Tickets/ZZ-6-on-the-folder/01-analyst.md
      Tickets/ZZ-6-on-the-folder/_index.md
      Knowledge/Tickets/ZZ-6.md
      Boards/Pipeline.md
      == Boards/Pipeline.md
      ## Backlog

      == Knowledge/Tickets/ZZ-6.md
      ---
      id: ZZ-6
      ---
      # ZZ-6

      == Tickets/ZZ-6-on-the-folder/01-analyst.md
      ---
      id: ZZ-6
      ---
      ## Log
      - opened

      == Tickets/ZZ-6-on-the-folder/_index.md
      ---
      id: ZZ-6
      ---
      ## Log
      "
    `);
  });

  it('notes import gives the vault of today', async () => {
    const vault = scratchFolder();
    const source = scratchFolder();
    putFiles(vault, [
      ['Tickets/ZZ-6-on-the-folder/02-researcher.md', '## Log\n'],
      ['Knowledge/Tickets/ZZ-6.md', 'an older page\n'],
    ]);
    putFiles(source, CORPUS_NOTES);

    const result = await importNotes(folderVault(vault), { filesUnder, replaceFile }, source, true);

    expect(`${JSON.stringify(result)}\n${filesWithText(vault)}`).toMatchInlineSnapshot(`
      "{"written":["Tickets/ZZ-6-on-the-folder/01-analyst.md","Tickets/ZZ-6-on-the-folder/_index.md","Knowledge/Tickets/ZZ-6.md","Boards/Pipeline.md"],"replacedTickets":["Tickets/ZZ-6-on-the-folder"],"replacedPages":["Knowledge/Tickets/ZZ-6.md"],"removed":["Tickets/ZZ-6-on-the-folder/02-researcher.md"]}
      == Boards/Pipeline.md
      ## Backlog

      == Knowledge/Tickets/ZZ-6.md
      ---
      id: ZZ-6
      ---
      # ZZ-6

      == Tickets/ZZ-6-on-the-folder/01-analyst.md
      ---
      id: ZZ-6
      ---
      ## Log
      - opened

      == Tickets/ZZ-6-on-the-folder/_index.md
      ---
      id: ZZ-6
      ---
      ## Log
      "
    `);
  });

  it('table alignment gives the count and the file of today', () => {
    const files = new MemoryTextFiles();
    files.write('tables.md', CORPUS_TABLES);

    const tables = alignFileTables(files, 'tables.md');

    expect(`${tables}\n${files.read('tables.md')}`).toMatchInlineSnapshot(`
      "2
      # Tables

      | a   | bb  |
      | --- | --- |
      | ccc | d   |

      Text between.

      | wide |         x |
      | :--- | --------: |
      | ż    | long cell |
      "
    `);
  });

  it('table alignment of a missing file gives the error of today', () => {
    const files = new MemoryTextFiles();

    const align = () => alignFileTables(files, 'gone.md');

    expect(align).toThrowErrorMatchingInlineSnapshot(`[Error: ENOENT: no such file or directory, open 'gone.md']`);
  });

  it('board scaffold on an empty board gives the answer and the board of today', async () => {
    const flow = scratchFlow({ board: '' });

    const answer = await boardInit(flow.ports);

    expect(`${answer.split('\n')[0]}\n${filesWithText(join(flow.vaultFolder, 'Boards'))}`).toMatchInlineSnapshot(`
      "board scaffolded in vault Manager
      == Pipeline.md
      ---
      kanban-plugin: basic
      ---

      ## Backlog

      ## Analyst

      ## Researcher

      ## Architect

      ## Developer

      ## QA

      ## Done

      %% kanban:settings
      {"kanban-plugin":"basic"}
      %%
      "
    `);
  });

  it('board scaffold on a board with entries gives the answer and the board of today', async () => {
    const flow = corpusFlow();

    const answer = await boardInit(flow.ports);

    expect(`${answer.split('\n')[0]}\n${filesWithText(join(flow.vaultFolder, 'Boards'))}`).toMatchInlineSnapshot(`
      "the board has cards; left as it is
      == Pipeline.md
      ---
      kanban-plugin: basic
      ---

      ## Backlog

      - [ ] [[Tickets/ZZ-2-old-card/_index|ZZ-2 · An old card]]


      ## Developer

      ## QA

      - [ ] [[Tickets/ZZ-9-kept/_index|ZZ-9 · Kept]]

      ## Done
      "
    `);
  });

  it('notes reindex gives the counts, the matches and the links of today', async () => {
    const vault = scratchFolder();
    putFiles(vault, [...CORPUS_NOTES, CORPUS_LINKED_NOTE]);
    const index = new NotesIndex({ file: join(scratchFolder(), 'notes-index.db'), root: vault, language: 'en' });
    const first = await index.rebuild();
    rmSync(join(vault, 'Boards/Pipeline.md'));

    const second = await index.rebuild();

    const matches = await index.matching(['log'], 'Tickets');
    const links = await index.links(CORPUS_LINKED_NOTE[0]);
    index.close();
    expect(`${first} ${second}\n${matches.join('\n')}\n${links.join('\n')}`).toMatchInlineSnapshot(`
      "5 4
      Tickets/ZZ-6-on-the-folder/01-analyst.md
      Tickets/ZZ-6-on-the-folder/04-developer.md
      Tickets/ZZ-6-on-the-folder/_index.md
      wikilink ZZ-5
      wikilink Tickets/ZZ-6-on-the-folder/_index"
    `);
  });
});
