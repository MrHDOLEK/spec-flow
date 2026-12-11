import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { claudeHome } from '#adapters/coding-agent/claude-home.fixture.ts';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { DESK_REPLY, DESK_SLOW_WORD, type DeskStandIn, HELD_ACTOR, LONG_AGENT_LINE, scriptedClaude } from '#adapters/coding-agent/scripted-claude.fixture.ts';
import { sdkExpectedCliVersion } from '#adapters/coding-agent';
import { progressLogPath } from '#adapters/progress-log-file';
import { ACTOR_NAMES, actorProfile, loadConfiguration, userFile } from '#adapters/settings-files';
import { COMMIT_IDENTITY } from '#lib/git-commands/commit-identity.fixture.ts';
import { installPath } from '#lib/install-root';
import { xdgFolders } from '#lib/xdg-folders';
import { ownerCommandTable } from '#processes/spec-flow/api';
import { ACTORS, DESK_NOT_AVAILABLE, DESK_STOPPED, LINE_TOO_LONG, notePath } from '#processes/spec-flow/values';

const CLI = installPath('src', 'cli.ts');
const GATE_FOLDER = 'spec-run-desk-gate';
const ID_PREFIX = 'ZZ';
const NIX_SHELL_FOLDER = /^nix-shell[.-]/;
const TITLE = ['Ask', 'the', 'desk'];
const HOOK = '# Specs\n\n## Project hook\n\n- **ID prefix:** ZZ\n- **Plans:** none. The spec file is the plan.\n- **Worktree:** no\n';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=spec-run gate', '-c', 'user.email=spec-run@gate.invalid'];
const KEPT_NAMES: readonly string[] = ['PATH', 'TERM', 'COLORTERM', 'LANG', 'LC_ALL', 'TMPDIR'];
const PANE_NAMES = /^(HC_[A-Z_]+|HERDR_[A-Z_]+|REX_[A-Z_]+|TERM_PROGRAM)$/;
const TERMINAL_SECONDS = 300;
const WIDE = 100;
const NARROW = 60;
const ENTER = '\r';
const ESC = '\u001b';
const DESK_MARK = '◆ desk';
const REPLY_BAR = '│';
const CHOOSER = 'Interrupt which actor?';
const DESK_TURN_END = ' desk -: log: ended:';
const STATUS_SIGN = 'API-price estimate so far';
const CUT_ROW = /\.\.\.\s*$/;
const STATUS_AND_HINT_JOIN = ' · ';
const WARNING_TEXT = 'desk gate injected warning';
const LOGGED = 'log: ';
const LONG_LINE_KIB = 9;
const MISSING_ACCOUNT = 'nobody-has-this-account';
const REAL_MODEL = 'claude-opus-5-5';
const REAL_LINES = ['researcher: note the date format', 'researcher: also read ADR_0003', 'researcher: keep the plan short'];

const ON_PSEUDO_TERMINAL = String.raw`
import fcntl, json, os, pty, re, select, signal, struct, sys, termios, time
seconds, columns, steps = int(sys.argv[1]), int(sys.argv[2]), json.loads(sys.argv[3])
pid, fd = pty.fork()
if pid == 0:
    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 30, columns, 0, 0))
    os.execv(sys.argv[4], sys.argv[4:])
signal.signal(signal.SIGALRM, lambda *_: os.kill(pid, signal.SIGKILL))
signal.alarm(seconds)
ANSI = re.compile(rb'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][0-9A-B]')
shown = b''
step = 0
since = time.monotonic()
def lines_in(path, part):
    if not os.path.exists(path):
        return 0
    with open(path) as held:
        return len([line for line in held.read().split('\n') if line and part in line])
def ready(entry):
    if 'file' in entry and lines_in(entry['file'], entry.get('match', '')) < entry.get('lines', 0):
        return False
    if 'file' in entry and not os.path.exists(entry['file']):
        return False
    if 'text' in entry and ANSI.sub(b'', shown).count(entry['text'].encode()) < entry.get('count', 1):
        return False
    return time.monotonic() - since >= entry.get('delay', 0)
def drained():
    global shown
    while select.select([fd], [], [], 0)[0]:
        data = os.read(fd, 65536)
        if not data:
            return
        shown += data
def typed(text):
    data = text.encode()
    for start in range(0, len(data), 256):
        os.write(fd, data[start:start + 256])
        time.sleep(0.01)
        drained()
while True:
    if step < len(steps) and ready(steps[step]):
        entry = steps[step]
        if 'send' in entry:
            typed(entry['send'])
        if entry.get('end'):
            os.kill(pid, signal.SIGTERM)
        sys.stderr.write(json.dumps({'step': step, 'at': time.monotonic()}) + '\n')
        step += 1
        since = time.monotonic()
    try:
        readable, _, _ = select.select([fd], [], [], 0.1)
        if readable:
            data = os.read(fd, 65536)
            if not data:
                break
            shown += data
    except OSError:
        break
os.waitpid(pid, 0)
sys.stdout.buffer.write(shown)
`;

type Step = { send?: string; file?: string; lines?: number; match?: string; text?: string; count?: number; delay?: number; end?: boolean };

type DeskBlock = { on?: boolean; turnsPerRun?: number; account?: string; model?: string };

type GatePlace = { specId: string; root: string; home: string; repo: string; notes: string; desk: DeskStandIn };

type Shown = { screen: string; times: number[] };

type Verdict = { ok: boolean; lines: string[] };

function gateBase(): string {
  const temporary = realpathSync(tmpdir());
  const nixShellTop = process.env.NIX_BUILD_TOP;
  const inNixShell = nixShellTop !== undefined && realpathSync(nixShellTop) === temporary && NIX_SHELL_FOLDER.test(basename(temporary));
  return join(inNixShell ? dirname(temporary) : temporary, GATE_FOLDER);
}

function takenSpecId(base: string): string {
  mkdirSync(base, { recursive: true });
  const numbers = readdirSync(base).map((name) => Number(name.slice(ID_PREFIX.length + 1)));
  for (let number = Math.max(0, ...numbers.filter(Number.isInteger)) + 1; ; number += 1) {
    const specId = `${ID_PREFIX}-${number}`;
    try {
      mkdirSync(join(base, specId));
      return specId;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

type StandInChoice = { realDesk?: (root: string) => string; holdBeforeStart?: boolean };

function placeOf(base: string, specId: string, choice: StandInChoice): GatePlace {
  const root = join(base, specId);
  const desk = {
    hold: join(root, 'hold'),
    log: join(root, 'desk.log'),
    ...(choice.realDesk === undefined ? {} : { realDesk: choice.realDesk(root) }),
    ...(choice.holdBeforeStart === true ? { holdBeforeStart: true } : {}),
  };
  return { specId, root, home: join(root, 'home'), repo: join(root, 'repo'), notes: join(root, 'notes'), desk };
}

function git(repo: string, args: string[]): void {
  const answer = spawnSync('git', ['-C', repo, ...QUIET_GIT, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`desk-gate: git ${args.join(' ')}: ${answer.stderr}`);
}

function deskText(desk: DeskBlock | undefined, accountHome: string | undefined): string[] {
  if (desk === undefined) return [];
  const fields = Object.entries(desk).map(([key, value]) => `  ${key}: ${String(value)}`);
  const accounts = accountHome === undefined || desk.account === undefined ? [] : ['accounts:', `  ${desk.account}:`, `    home: ${accountHome}`];
  return ['desk:', ...fields, ...accounts];
}

function configurationText(home: string, notes: string, desk: DeskBlock | undefined, accountHome: string | undefined): string {
  return `${[
    'notes:',
    '  backend: folder',
    `  folder: ${notes}`,
    'secrets:',
    '  source: file',
    '  checkModelInput: false',
    ...deskText(desk, accountHome),
    '',
  ].join('\n')}${standInMachineText(home)}`;
}

function madePlace(place: GatePlace, desk: DeskBlock | undefined, accountHome?: string): void {
  for (const folder of [dirname(userFile(xdgFolders({}, place.home).configuration)), join(place.repo, 'docs', 'specs'), place.notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(userFile(xdgFolders({}, place.home).configuration), configurationText(place.home, place.notes, desk, accountHome));
  writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), HOOK);
  git(place.repo, ['init', '-q', '-b', 'main']);
  git(place.repo, ['add', 'docs/specs/README.md']);
  git(place.repo, ['commit', '-q', '-m', 'docs: hook']);
}

function keptEnvironment(withPanes: boolean): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name, value]) => value !== undefined && (KEPT_NAMES.includes(name) || (withPanes && PANE_NAMES.test(name)))),
  );
}

function runEnvironment(place: GatePlace, claudePath: string, withPanes = false): NodeJS.ProcessEnv {
  const { configuration } = loadConfiguration({ home: place.home, cwd: place.repo, env: {} });
  const plugins = [...new Set(ACTOR_NAMES.flatMap((actor) => actorProfile(configuration, actor).plugins))];
  return {
    ...keptEnvironment(withPanes),
    HOME: place.home,
    SPEC_LOCK_DIR: join(place.root, 'locks'),
    SPEC_RUN_CLAUDE_HOME: claudeHome(plugins.map((name) => ({ name, enabled: true }))),
    SPEC_RUN_CLAUDE_PATH: claudePath,
    ...COMMIT_IDENTITY,
  };
}

function quietRun(place: GatePlace, env: NodeJS.ProcessEnv, args: string[]): void {
  const answer = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env, encoding: 'utf8' });
  if (answer.status !== 0) throw new Error(`desk-gate: spec-run ${args.join(' ')}: ${answer.stderr}`);
}

function python(): string {
  return spawnSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
}

function installedClaude(): string {
  const found = spawnSync('/bin/sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim();
  if (found === '') throw new Error('desk-gate: real-desk needs claude on PATH');
  return found;
}

async function onTerminal(place: GatePlace, env: NodeJS.ProcessEnv, steps: readonly Step[], options: { columns?: number; nodeFlags?: string[] } = {}): Promise<Shown> {
  const program = [process.execPath, ...(options.nodeFlags ?? []), CLI, 'start', place.specId];
  const args = ['-I', '-c', ON_PSEUDO_TERMINAL, String(TERMINAL_SECONDS), String(options.columns ?? WIDE), JSON.stringify(steps), ...program];
  const child = spawn(python(), args, { cwd: place.repo, env });
  let raw = '';
  let marks = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    raw += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    marks += chunk;
  });
  await new Promise((done) => child.once('close', done));
  rmSync(place.desk.hold, { force: true });
  const times = marks.split('\n').flatMap((line) => (line.startsWith('{') ? [(JSON.parse(line) as { at: number }).at] : []));
  return { screen: stripVTControlCharacters(raw), times };
}

function prepared(desk: DeskBlock | undefined, choice: StandInChoice = {}, accountHome?: (root: string) => string): GatePlace {
  const base = gateBase();
  const place = placeOf(base, takenSpecId(base), choice);
  madePlace(place, desk, accountHome?.(place.root));
  writeFileSync(place.desk.hold, '');
  process.stderr.write(`desk-gate: scratch spec ${place.specId} in ${place.root}\n`);
  return place;
}

function standIn(place: GatePlace): string {
  return scriptedClaude(join(place.root, 'bin'), { desk: place.desk });
}

function startedPlace(place: GatePlace, env: NodeJS.ProcessEnv): void {
  quietRun(place, env, ['board', 'init']);
  quietRun(place, env, ['new', '--no-start', place.specId, ...TITLE]);
}

function textOf(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function notesOf(place: GatePlace): Record<string, string> {
  const tickets = join(place.notes, 'Tickets');
  const ticket = existsSync(tickets) ? readdirSync(tickets).find((name) => name.startsWith(`${place.specId}-`)) : undefined;
  return Object.fromEntries(ACTORS.map((actor) => [actor, ticket === undefined ? '' : textOf(join(place.notes, notePath(`Tickets/${ticket}`, actor)))]));
}

function count(text: string, part: string): number {
  return text.split(part).length - 1;
}

function deskTurns(place: GatePlace): string[] {
  return textOf(place.desk.log).split('\n').filter(Boolean);
}

function inNoNote(place: GatePlace, line: string): boolean {
  return Object.values(notesOf(place)).every((note) => !note.includes(line));
}

function onlyHeldNote(place: GatePlace, line: string): boolean {
  const notes = notesOf(place);
  return ACTORS.every((actor) => count(notes[actor] ?? '', line) === (actor === HELD_ACTOR ? 1 : 0));
}

function verdict(checks: Record<string, boolean>): Verdict {
  const failed = Object.entries(checks).flatMap(([name, passed]) => (passed ? [] : [name]));
  return { ok: failed.length === 0, lines: failed.map((name) => `failed: ${name}`) };
}

function heldThen(steps: readonly Step[], place: GatePlace): Step[] {
  return [{ file: `${place.desk.hold}.held` }, { delay: 1 }, ...steps, { delay: 3, end: true }];
}

function typedLine(line: string): Step {
  return { send: `${line}${ENTER}` };
}

function deskAnswered(place: GatePlace, turns: number): Step {
  return { file: place.desk.log, lines: turns, delay: 2 };
}

async function deskCase(desk: DeskBlock, steps: (place: GatePlace) => Step[], judge: (place: GatePlace, shown: Shown) => Verdict, columns = WIDE, choice: StandInChoice = {}): Promise<Verdict> {
  const place = prepared(desk, choice);
  const env = runEnvironment(place, standIn(place));
  startedPlace(place, env);
  return judge(place, await onTerminal(place, env, heldThen(steps(place), place), { columns }));
}

const PLAIN_LINE = 'how far is the run?';
const FORWARDED_LINE = 'researcher: also read ADR_0003';
const BARE_TELL = 'tell researcher also read ADR_0003';

function warningModule(root: string, held: string, atFirstWrite: boolean): string {
  const path = join(root, atFirstWrite ? 'warn-at-write.mjs' : 'warn-in-view.mjs');
  const inView = [
    "import { existsSync } from 'node:fs';",
    'const started = performance.now();',
    `const timer = setInterval(() => { if (performance.now() - started >= 5000 && existsSync(${JSON.stringify(held)})) { clearInterval(timer); process.emitWarning(${JSON.stringify(WARNING_TEXT)}); } }, 100);`,
    'timer.unref();',
  ];
  const atWrite = [
    'const write = process.stdout.write.bind(process.stdout);',
    'let warned = false;',
    `process.stdout.write = (...parts) => { if (!warned) { warned = true; process.stderr.write(${JSON.stringify(`(node:1) Warning: ${WARNING_TEXT}\n`)}); } return write(...parts); };`,
  ];
  writeFileSync(path, `${(atFirstWrite ? atWrite : inView).join('\n')}\n`);
  return path;
}

function newerPatch(version: string): string {
  const [major, minor, patch] = version.split('.');
  return `${major}.${minor}.${Number(patch) + 1}`;
}

function newerClaude(place: GatePlace, standInPath: string, version: string): string {
  const path = join(place.root, 'bin', 'claude-newer');
  writeFileSync(path, `#!/bin/sh\ncase "$1" in --version|-v) echo "${version} (Claude Code)"; exit 0;; esac\nexec "${standInPath}" "$@"\n`);
  chmodSync(path, 0o755);
  return path;
}

function replyUnderAnyText(screen: string): boolean {
  const rows = screen.split(/\r?\n|\r/);
  const mark = rows.findIndex((row) => row.trim() === DESK_MARK);
  return mark >= 0 && rows.slice(mark + 1).some((row) => row.startsWith(`${REPLY_BAR} `));
}

function replyUnderMark(screen: string): boolean {
  const rows = screen.split(/\r?\n|\r/);
  const mark = rows.findIndex((row) => row.trim() === DESK_MARK);
  const reply = rows.findIndex((row) => row.includes(`${REPLY_BAR} ${DESK_REPLY}`));
  return mark >= 0 && reply > mark;
}

function standInDesk(root: string): string {
  return scriptedClaude(join(root, 'desk-bin'), { desk: { hold: join(root, 'hold'), log: join(root, 'desk.log') } });
}

function standInAccount(root: string): string {
  const home = join(root, 'owner-home');
  mkdirSync(home, { recursive: true });
  return home;
}

function loggedLines(place: GatePlace, part: string): string[] {
  return textOf(progressLogPath(join(xdgFolders({}, place.home).state, 'spec-run'), place.specId))
    .split('\n')
    .filter((line) => line.includes(LOGGED) && line.includes(part));
}

const CASES: Record<string, (accountHome: string | undefined, standInOnly: boolean) => Promise<Verdict>> = {
  reply: () =>
    deskCase(
      { on: true },
      (place) => [typedLine(PLAIN_LINE), deskAnswered(place, 1)],
      (place, shown) => verdict({ 'reply under the desk mark': replyUnderMark(shown.screen), 'no note line': inNoNote(place, PLAIN_LINE) }),
    ),
  forward: () =>
    deskCase(
      { on: true },
      (place) => [typedLine(FORWARDED_LINE), deskAnswered(place, 1)],
      (place) => verdict({ 'the researcher note holds the line once': onlyHeldNote(place, FORWARDED_LINE) }),
    ),
  'no-desk': () =>
    deskCase(
      { on: true, account: MISSING_ACCOUNT },
      () => [typedLine(PLAIN_LINE), { delay: 3 }],
      (place, shown) =>
        verdict({ 'the working actor holds the line': onlyHeldNote(place, PLAIN_LINE), 'no desk turn': deskTurns(place).length === 0, 'the view says the desk is not available': shown.screen.includes(DESK_NOT_AVAILABLE) }),
    ),
  menu: () =>
    deskCase(
      { on: true },
      () => [{ send: '/' }, { delay: 2 }, { send: 'status' }, { delay: 1 }, { send: ENTER }, { delay: 3 }],
      (place, shown) =>
        verdict({
          'the menu lists the commands': ownerCommandTable.every((row) => shown.screen.includes(`/${row.name}`)),
          'status ran': shown.screen.includes(STATUS_SIGN),
          'no desk turn': deskTurns(place).length === 0,
        }),
    ),
  esc: () =>
    deskCase(
      { on: true },
      (place) => [typedLine(`answer ${DESK_SLOW_WORD}`), { file: place.desk.log, delay: 1 }, { send: ESC }, { delay: 3 }],
      (place, shown) => verdict({ 'desk stopped': shown.screen.includes(DESK_STOPPED), 'no chooser': !shown.screen.includes(CHOOSER), 'no fallback': inNoNote(place, DESK_SLOW_WORD) }),
      WIDE,
      { holdBeforeStart: true },
    ),
  cap: () =>
    deskCase(
      { on: true, turnsPerRun: 1 },
      (place) => [typedLine('first line'), deskAnswered(place, 1), typedLine('second line'), { delay: 3 }],
      (place) => verdict({ 'one desk turn': deskTurns(place).length === 1, 'the second line reaches the working actor': onlyHeldNote(place, 'second line'), 'the first line in no note': inNoNote(place, 'first line') }),
    ),
  'long-line': () =>
    deskCase(
      { on: true },
      () => [typedLine(`long ${'w'.repeat(LONG_LINE_KIB * 1024)}`), { delay: 3 }],
      (place, shown) => verdict({ 'one refusal line': count(shown.screen, LINE_TOO_LONG) === 1, 'no desk turn': deskTurns(place).length === 0, 'no note line': inNoNote(place, 'wwwwwwwwww') }),
    ),
  wrap: () =>
    deskCase(
      { on: true },
      () => [{ delay: 3 }],
      (_place, shown) => {
        const rows = shown.screen.split(/\r?\n|\r/);
        const words = LONG_AGENT_LINE.split(' ');
        const near = rows.filter((row) => !row.includes(STATUS_AND_HINT_JOIN) && words.some((word) => word.length > 6 && row.includes(word)));
        return verdict({ 'every word shows': words.every((word) => shown.screen.includes(word)), 'no cut row near the line': near.every((row) => !CUT_ROW.test(row)) });
      },
      NARROW,
    ),
  warning: async () => {
    const place = prepared({ on: true });
    const env = runEnvironment(place, standIn(place));
    startedPlace(place, env);
    const module = warningModule(place.root, `${place.desk.hold}.held`, false);
    const shown = await onTerminal(place, env, heldThen([{ delay: 8 }], place), { nodeFlags: ['--import', module] });
    return verdict({ 'the warning is off the screen': !shown.screen.includes(WARNING_TEXT), 'one log: line holds it': loggedLines(place, WARNING_TEXT).length === 1 });
  },
  'own-warning': async () => {
    const place = prepared({ on: true });
    const newer = newerPatch(sdkExpectedCliVersion());
    const env = runEnvironment(place, newerClaude(place, standIn(place), newer));
    startedPlace(place, env);
    const shown = await onTerminal(place, env, heldThen([{ delay: 2 }], place));
    return verdict({ 'the warning is on the screen': shown.screen.includes(`warning: claude ${newer} is newer`), 'no log: line holds it': loggedLines(place, newer).length === 0 });
  },
  'no-view-warning': async () => {
    const place = prepared(undefined);
    const env = runEnvironment(place, standIn(place));
    const module = warningModule(place.root, '', true);
    const answer = spawnSync(process.execPath, ['--import', module, CLI, 'status'], { cwd: place.repo, env, encoding: 'utf8' });
    return verdict({ 'stderr holds the warning once': count(answer.stderr, WARNING_TEXT) === 1 });
  },
  panes: async () => {
    const place = prepared({ on: true });
    const env = runEnvironment(place, standIn(place), true);
    startedPlace(place, env);
    const shown = await onTerminal(place, env, heldThen([{ delay: 5 }], place));
    const firstWords = LONG_AGENT_LINE.split(' ').slice(0, 6).join(' ');
    return verdict({ 'the run pane shows the researcher': shown.screen.includes(HELD_ACTOR), 'the run pane shows none of its text': !shown.screen.includes(firstWords) });
  },
  'real-desk': async (accountHome, standInOnly) => {
    if (accountHome === undefined && !standInOnly) throw new Error('desk-gate: real-desk needs --account <the account home of the owner>');
    const choice: StandInChoice = { realDesk: standInOnly ? standInDesk : installedClaude };
    const place = prepared({ on: true, account: 'owner', model: REAL_MODEL }, choice, standInOnly || accountHome === undefined ? standInAccount : () => accountHome);
    const env = runEnvironment(place, standIn(place));
    startedPlace(place, env);
    const logPath = progressLogPath(join(xdgFolders({}, place.home).state, 'spec-run'), place.specId);
    const asked = [PLAIN_LINE, ...REAL_LINES].flatMap((line, index) => [typedLine(line), { file: logPath, match: DESK_TURN_END, lines: index + 1 }]);
    const shown = await onTerminal(place, env, heldThen(asked, place));
    const seconds = shown.times.slice(2, 2 + asked.length).flatMap((at, index, all) => (index % 2 === 1 ? [Math.round(at - (all[index - 1] ?? at))] : []));
    process.stdout.write(`desk-gate: seconds from Enter to each reply: ${seconds.join(', ')}\n`);
    for (const line of textOf(progressLogPath(join(xdgFolders({}, place.home).state, 'spec-run'), place.specId)).split('\n').filter((row) => row.includes(' desk ') && row.includes('context:'))) process.stdout.write(`desk-gate: ${line}\n`);
    return verdict({
      'the desk replied': replyUnderAnyText(shown.screen),
      'each line ended one desk turn': loggedLines(place, 'ended:').filter((line) => line.includes(DESK_TURN_END)).length === asked.length / 2,
      'each role line reached the researcher once': REAL_LINES.every((line) => onlyHeldNote(place, line)),
    });
  },
  'bare-words': () =>
    deskCase(
      { on: true },
      (place) => [typedLine('status'), { delay: 3 }, typedLine(BARE_TELL), deskAnswered(place, 1)],
      (place, shown) => {
        const turns = deskTurns(place);
        return verdict({
          'status ran': shown.screen.includes(STATUS_SIGN),
          'one desk turn for the tell line': turns.length === 1 && (turns[0] ?? '').includes(BARE_TELL),
          'reply under the desk mark': shown.screen.includes(DESK_REPLY),
          'no note line': inNoNote(place, BARE_TELL),
        });
      },
    ),
};

const { values } = parseArgs({ options: { case: { type: 'string' }, account: { type: 'string' }, 'stand-in-desk': { type: 'boolean' } } });
const played = values.case === undefined ? undefined : CASES[values.case];
if (played === undefined) throw new Error(`desk-gate: --case takes one of ${Object.keys(CASES).join(', ')}`);
const result = await played(values.account, values['stand-in-desk'] === true);
for (const line of result.lines) process.stdout.write(`${line}\n`);
process.stdout.write(`${result.ok ? 'ok' : 'FAILED'}\n`);
process.exitCode = result.ok ? 0 : 1;
