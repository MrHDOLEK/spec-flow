import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CliDeps, EXIT, main, type Screens } from './cli.ts';
import { PROCESS_TEST_MS } from './process-test-timeout.fixture.ts';
import { installPath } from '#lib/install-root';

const PLAIN: Screens = { out: { width: 80, colour: false }, err: { width: 80, colour: false } };
const COLOURED: Screens = { out: { width: 80, colour: true }, err: { width: 80, colour: true } };
const ESCAPE = '\u001b[';
const COMMAND_FOLDER = installPath('src/command-line/commands');
const COMMAND_FILE = /^([a-z][a-z-]*)\.ts$/;
const COMMAND_EXPORT = /^export const command\b/m;

function commandFiles(): string[] {
  return readdirSync(COMMAND_FOLDER)
    .map((file) => COMMAND_FILE.exec(file)?.[1])
    .filter((name): name is string => name !== undefined && COMMAND_EXPORT.test(readFileSync(join(COMMAND_FOLDER, `${name}.ts`), 'utf8')));
}

async function ran(argv: string[], screens: Screens = PLAIN) {
  const out: string[] = [];
  const err: string[] = [];
  const deps = { env: {}, cwd: import.meta.dirname, print: (line: string) => out.push(line), warn: (line: string) => err.push(line) } as unknown as CliDeps;
  const code = await main(argv, deps, screens);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const TOP_HELP = `\
 spec-run: runs the spec flow's actors on a spec, each actor in its own Claude
 Agent SDK session.

 Usage: spec-run <command> [options]

╭─ Run a spec ─────────────────────────────────────────────────────────────────╮
│ abandon  End the open run of a spec, so that a new run can start.            │
│ new      Open a spec with its ticket folder and its card in Backlog.         │
│ resume   Ask the open questions and permissions again, then go on.           │
│ start    Run a spec from its next actor until a suspend or the end.          │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Run a process ──────────────────────────────────────────────────────────────╮
│ run  Run one execution of a process on a subject until its end.              │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Inspect ────────────────────────────────────────────────────────────────────╮
│ access   Show what one actor may read, write, reach and load.                │
│ explain  Print the plan of a spec in three views.                            │
│ status   Show the latest run of each spec, or of one.                        │
│ watch    Follow the progress log of a spec.                                  │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Board and notes ────────────────────────────────────────────────────────────╮
│ align  Pad the tables of Markdown files.                                     │
│ board  Make, sync or show the board in the vault.                            │
│ vault  Search the notes index, and move notes between places.                │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Server and sessions ────────────────────────────────────────────────────────╮
│ attach  Follow a spec that runs under serve, and answer its prompts.         │
│ mcp     Serve the session server over stdio.                                 │
│ serve   Start the run server.                                                │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Set up ─────────────────────────────────────────────────────────────────────╮
│ account     Add, list or remove the Claude Code account homes.               │
│ completion  Print a shell completion script.                                 │
│ config      Show, check and edit the configuration.                          │
│ install     Set up or check the machine.                                     │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Options ────────────────────────────────────────────────────────────────────╮
│ --help     -h  Show this help and exit.                                      │
│ --version      Show the version of spec-run and Node, and exit.              │
╰──────────────────────────────────────────────────────────────────────────────╯

 Run 'spec-run <command> --help' for more.`;

const START_HELP = `\
 Usage: spec-run start <ID> [options]

 Run a spec from its next actor until a suspend or the end.

 Runs each actor in turn, from the next one, until a suspend or the end. When
 the run suspends, it names the stop and exits with code 3. Then you do what
 the stop asks and run resume.

╭─ Arguments ──────────────────────────────────────────────────────────────────╮
│ *  <ID>  The spec ID, such as AG-9. [required]                               │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Options ────────────────────────────────────────────────────────────────────╮
│ --auto                     Let the agents settle the questions in this run.  │
│                            Some kinds of question still wait for you.        │
│ --noauto                   Ask you every question in this run. Without       │
│                            --auto or --noauto, the run keeps the auto of the │
│                            spec.                                             │
│ --autonomy        <name>   Choose the answer policy by name: auto, noauto or │
│                            auto-until-architect. It excludes --auto and      │
│                            --noauto.                                         │
│ --archive                  At the close, copy the Spec Kit files into the    │
│                            knowledge place, without asking.                  │
│ --archive-to      <place>  As --archive, into another folder, named from the │
│                            top of the notes.                                 │
│ --noarchive                At the close, skip the Spec Kit archive, without  │
│                            asking.                                           │
│ --server          <url>    Start the spec on a running serve at this URL,    │
│                            then follow it as attach does.                    │
│ --help        -h           Show this help and exit.                          │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Examples ───────────────────────────────────────────────────────────────────╮
│ spec-run start AG-9                                                          │
│   Run AG-9 in this terminal and ask you each question.                       │
│ spec-run start AG-9 --auto                                                   │
│   Run AG-9 and let the agents settle the questions.                          │
│ spec-run start AG-9 --server http://127.0.0.1:4112                           │
│   Start AG-9 on the run server and follow it.                                │
╰──────────────────────────────────────────────────────────────────────────────╯`;

const CONFIG_SHOW_HELP = `\
 Usage: spec-run config show [<actor>] [options]

 Print each value of the configuration.

 Prints each value as a dotted path and its value, after all layers join.

╭─ Arguments ──────────────────────────────────────────────────────────────────╮
│ <actor>  Show the values under actors for this actor only. [choices:         │
│          analyst, researcher, architect, developer, qa, critic, close,       │
│          postmortem]                                                         │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Options ────────────────────────────────────────────────────────────────────╮
│ --origin      Name the layer and the file of each value.                     │
│ --help    -h  Show this help and exit.                                       │
╰──────────────────────────────────────────────────────────────────────────────╯
╭─ Examples ───────────────────────────────────────────────────────────────────╮
│ spec-run config show qa --origin                                             │
│   Show each value of qa and the layer it comes from.                         │
╰──────────────────────────────────────────────────────────────────────────────╯`;

const TYPO_ERROR = `\
╭─ Error ──────────────────────────────────────────────────────────────────────╮
│ unknown command strat                                                        │
│ Did you mean start?                                                          │
╰──────────────────────────────────────────────────────────────────────────────╯
 Try 'spec-run --help'`;

describe('cli help', { timeout: PROCESS_TEST_MS }, () => {
  it('help: spec-run, --help, -h and help print the same top help and exit 0', async () => {
    for (const argv of [[], ['--help'], ['-h'], ['help']]) {
      expect(await ran(argv)).toEqual({ code: EXIT.done, out: TOP_HELP, err: '' });
    }
  });

  it('help lists every command', async () => {
    const names = commandFiles();

    const { out } = await ran(['--help']);

    expect(names.filter((name) => !out.includes(`│ ${name} `))).toEqual([]);
  });

  it('help: start --help, start -h and help start print the help of start', async () => {
    for (const argv of [['start', '--help'], ['start', 'ZZ-1', '-h'], ['help', 'start']]) {
      expect(await ran(argv)).toEqual({ code: EXIT.done, out: START_HELP, err: '' });
    }
  });

  it('help: config show --help and help config show print the help of the subcommand', async () => {
    for (const argv of [['config', 'show', '--help'], ['config', '--origin', 'show', '-h'], ['help', 'config', 'show']]) {
      expect(await ran(argv)).toEqual({ code: EXIT.done, out: CONFIG_SHOW_HELP, err: '' });
    }
  });

  it('help: a typo of a command prints the error panel with a suggestion and exits 2', async () => {
    expect(await ran(['strat'])).toEqual({ code: EXIT.usage, out: '', err: TYPO_ERROR });
  });

  it('help: a typo of an option or a subcommand suggests the near name and the help to try', async () => {
    const option = await ran(['start', 'ZZ-1', '--nauto']);
    expect(option.code).toBe(EXIT.usage);
    expect(option.err).toContain('│ unknown option --nauto');
    expect(option.err).toContain('│ Did you mean --auto?');
    expect(option.err.split('\n').at(-1)).toBe(" Try 'spec-run start --help'");
    const sub = await ran(['board', 'synk']);
    expect(sub.err).toContain('│ Did you mean sync?');
    expect(sub.err.split('\n').at(-1)).toBe(" Try 'spec-run board --help'");
    expect((await ran(['--verison'])).err).toContain('│ Did you mean --version?');
  });

  it('help: a missing argument is one line in the error panel, with no stack trace', async () => {
    const missing = await ran(['start']);
    expect(missing.code).toBe(EXIT.usage);
    expect(missing.err.split('\n').filter((line) => line.startsWith('│'))).toEqual([`│ ${'start takes one spec ID'.padEnd(76)} │`]);
    expect(missing.err).not.toMatch(/^\s+at /m);
  });

  it('help: --version prints spec-run and Node with their versions', async () => {
    const { version } = JSON.parse(readFileSync(installPath('package.json'), 'utf8')) as { version: string };
    expect(await ran(['--version'])).toEqual({ code: EXIT.done, out: `spec-run ${version}\nnode ${process.version}`, err: '' });
  });

  it('help: colour paints names cyan and the error border red, and plain output holds no escape', async () => {
    const coloured = await ran([], COLOURED);
    expect(coloured.out).toContain(`${ESCAPE}1m${ESCAPE}36mstart${ESCAPE}39m${ESCAPE}22m`);
    expect((await ran(['strat'], COLOURED)).err).toContain(`${ESCAPE}31m╭─ ${ESCAPE}39m`);
    expect((await ran([])).out).not.toContain(ESCAPE);
    expect((await ran(['strat'])).err).not.toContain(ESCAPE);
  });
});
