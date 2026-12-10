import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SpecFlowPorts } from '#processes/spec-flow/io';
import { BOARD, type Spec } from '#processes/spec-flow/values';
import { type ScratchFlow, scratchFlow } from '../flow-record/scratch-flow.fixture.ts';
import { resolveSpec } from '#adapters/spec-files';
import { specNew } from '#processes/spec-flow/api';
import { boardInit, boardInitMissing, boardRebuild, fillProjectHook, moveCard } from '#processes/spec-flow/io';

const SPEC_TEXT =
  '---\nid: ZZ-1\ntitle: A test\nstep: developer\nstatus: doing\nbranch: main\nrepo: x\nupdated: 2000-01-01\ntags: []\n---\n<!-- spec-card -->\n\n## Log\n';

describe('flow: the board', () => {
  let flow: ScratchFlow;
  let ports: SpecFlowPorts;
  let spec: Spec;
  const board = (): string => readFileSync(join(flow.vaultFolder, BOARD), 'utf8');
  const lines = (): string[] => board().split('\n');

  beforeAll(async () => {
    flow = scratchFlow();
    ports = flow.ports;
    writeFileSync(join(flow.specRoot, 'ZZ-1-a-test.md'), SPEC_TEXT);
    spec = await resolveSpec(ports, 'ZZ-1');
  });

  it('flow: a card moves to one column and the board keeps its columns', async () => {
    await moveCard(ports, spec, 'QA');
    await moveCard(ports, spec, 'Done', 'x');
    expect(lines().filter((line) => line.includes('ZZ-1'))).toHaveLength(1);
    expect(lines().some((line) => /^- \[x\] .*ZZ-1/.test(line))).toBe(true);
    expect(lines()).toContain('## Backlog');
  });

  it('flow: ten cards moved at once all land on the board', async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        moveCard(ports, { id: `C-${index + 1}`, title: 'card', ticketFolder: `Tickets/C-${index + 1}` }, 'QA'),
      ),
    );
    expect(lines().filter((line) => /C-[0-9]/.test(line))).toHaveLength(10);
  });

  it('flow: the lock is free after the moves', () => {
    expect(existsSync(flow.boardLock.path)).toBe(false);
  });

  it("flow: the board's lock is named for its vault", () => {
    expect(basename(flow.boardLock.path)).toBe(`board-${ports.vaultName}.lock`);
  });

  it('flow: a held lock refuses the move and writes nothing', async () => {
    mkdirSync(flow.boardLock.path, { recursive: true });
    copyFileSync(join(flow.vaultFolder, BOARD), join(flow.folder, 'board-before'));
    flow.boardLock.tries = 1;
    const owner = { id: 'C-99', title: 'card', ticketFolder: 'Tickets/C-99' };
    await expect(moveCard(ports, owner, 'QA')).rejects.toThrow('the board is locked');
    expect(board()).toBe(readFileSync(join(flow.folder, 'board-before'), 'utf8'));
  });

  it('flow: a lock left behind by a dead process is taken over', async () => {
    const past = new Date('2000-01-01T00:00:00');
    utimesSync(flow.boardLock.path, past, past);
    await moveCard(ports, { id: 'C-99', title: 'card', ticketFolder: 'Tickets/C-99' }, 'QA');
    expect(board()).toContain('C-99');
    expect(existsSync(flow.boardLock.path)).toBe(false);
  });
});

describe('board', () => {
  it('board: init writes the project hook from what the repository shows, with a placeholder for the rest, once', async () => {
    const flow = scratchFlow({ board: '' });
    flow.ports.place.repoName = 'print-date';
    mkdirSync(join(flow.folder, 'docs', 'ADR'), { recursive: true });
    writeFileSync(join(flow.folder, 'CLAUDE.md'), '# rules\n');
    const hook = join(flow.specRoot, 'README.md');
    const said = (await boardInit(flow.ports)).split('\n');
    const text = readFileSync(hook, 'utf8');
    const asked = text.split('\n').filter((line) => line.includes('<ask the owner: '));
    const notice = [`the project hook ${hook} still asks the owner in ${asked.length} lines. spec-run new, start and resume ask them on a terminal, and refuse without one:`, ...asked];
    expect(asked.length).toBeGreaterThan(0);
    expect(said).toEqual(['board scaffolded in vault Manager', `project hook written: ${hook}, with the ID prefix PR from the repository's name.`, ...notice]);
    expect(text).toContain('## Project hook\n\n- **ID prefix:** PR\n');
    expect(text).toContain('- **Decision record:** `docs/ADR/`\n');
    expect(text).toContain('- **Guardrails:** `CLAUDE.md`\n');
    expect(text).toMatch(/^- \*\*Plans:\*\* <ask the owner: /m);
    expect(text).toMatch(/^- \*\*Verification:\*\* <ask the owner: /m);
    writeFileSync(hook, `${text}- **Worktree:** yes\n`);
    expect((await boardInit(flow.ports)).split('\n')).toEqual(['board scaffolded in vault Manager', ...notice]);
    expect(readFileSync(hook, 'utf8')).toContain('- **Worktree:** yes');
    const opened = await specNew(flow.ports, { title: 'First' }).catch((error: Error) => error.message);
    expect(String(opened)).not.toContain('holds no project hook');
  });

  it('board: init scaffolds the seven columns, and a rebuild keeps cards of other repositories', async () => {
    const flow = scratchFlow({ board: '' });
    writeFileSync(join(flow.specRoot, 'README.md'), '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n');
    expect(await boardInit(flow.ports)).toBe('board scaffolded in vault Manager');
    expect(readFileSync(join(flow.vaultFolder, BOARD), 'utf8').match(/^## /gm)).toHaveLength(7);
    await moveCard(flow.ports, { id: 'AG-8', title: 'other repository', ticketFolder: 'Tickets/AG-8-other' }, 'Developer');
    writeFileSync(join(flow.specRoot, 'ZZ-2-b.md'), SPEC_TEXT.replace('ZZ-1', 'ZZ-2').replace('status: doing', 'status: todo'));
    writeFileSync(join(flow.specRoot, 'ZZ-10-c.md'), SPEC_TEXT.replace('ZZ-1', 'ZZ-10').replace('step: developer', 'step: qa'));
    expect(await boardRebuild(flow.ports)).toBe('Backlog 1 · Developer 1 · QA 1 · ');
    expect(await boardInit(flow.ports)).toBe('the board has cards; left as it is');
    const text = readFileSync(join(flow.vaultFolder, BOARD), 'utf8');
    expect(text).toContain('- [ ] [[Tickets/AG-8-other/_index|AG-8 · other repository]]');
    expect(text).toContain('## Backlog\n\n- [ ] [[Tickets/ZZ-2-b/_index|ZZ-2 · A test]]');
    expect(text).toContain('## QA\n\n- [ ] [[Tickets/ZZ-10-c/_index|ZZ-10 · A test]]');
  });

  it('board: init of the missing parts scaffolds a missing board and writes a missing hook, and skips each part that exists with no line', async () => {
    const flow = scratchFlow();
    flow.ports.place.repoName = 'print-date';
    rmSync(join(flow.vaultFolder, BOARD));
    const hook = join(flow.specRoot, 'README.md');

    const made = await boardInitMissing(flow.ports);
    await moveCard(flow.ports, { id: 'AG-8', title: 'other repository', ticketFolder: 'Tickets/AG-8-other' }, 'Developer');
    const boardBefore = readFileSync(join(flow.vaultFolder, BOARD), 'utf8');
    const hookBefore = readFileSync(hook, 'utf8');
    const skipped = await boardInitMissing(flow.ports);

    expect({ made, columns: boardBefore.match(/^## /gm)?.length, skipped, board: readFileSync(join(flow.vaultFolder, BOARD), 'utf8'), hook: readFileSync(hook, 'utf8') }).toEqual({
      made: { lines: ['board scaffolded in vault Manager', `project hook written: ${hook}, with the ID prefix PR from the repository's name.`], refusal: undefined },
      columns: 7,
      skipped: { lines: [], refusal: undefined },
      board: boardBefore,
      hook: hookBefore,
    });
  });

  it('board: init of the missing parts refuses in one line when the vault does not answer, and writes nothing', async () => {
    const flow = scratchFlow();
    const commands: string[] = [];
    const silent: SpecFlowPorts = {
      ...flow.ports,
      documents: {
        ...flow.ports.documents,
        run: async (command) => {
          commands.push(command);
          return '';
        },
      },
    };

    const refused = await boardInitMissing(silent);

    expect({ refused, commands, hook: existsSync(join(flow.specRoot, 'README.md')) }).toEqual({
      refused: { lines: [], refusal: 'vault Manager did not answer: open Obsidian, then run the same command again' },
      commands: ['read'],
      hook: false,
    });
  });

  it('project hook: a fill that leaves a line asking counts the lines it filled and returns the refusal', async () => {
    const flow = scratchFlow({ board: '' });
    const hook = join(flow.specRoot, 'README.md');
    mkdirSync(flow.specRoot, { recursive: true });
    writeFileSync(hook, '## Project hook\n\n- **Verification:** <ask the owner: the command>\n- **Commit:** <ask the owner: the hooks>\n');

    const filled = fillProjectHook(flow.ports, { Verification: '`npm test`', Commit: '' });

    expect(filled).toEqual({
      line: `project hook filled: ${hook}, 1 lines, and 1 lines still ask the owner`,
      refusal: `the project hook ${hook} still asks the owner in 1 lines. Run the same command again on a terminal to answer them`,
    });
  });
});
