import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { sdkExpectedCliVersion } from '#adapters/coding-agent';
import { progressLine, progressLogPath } from '#adapters/progress-log-file';
import { EMPTY_BOARD } from '#processes/spec-flow/values';

const CLI = join(import.meta.dirname, 'cli.ts');
const ALT_SCREEN_ON = '\u001b[?1049h';
const VIEW_FRAME_ON = '\u001b[?2026h';
const VIEW_FRAME_OFF = '\u001b[?2026l';
const TERMINAL_SECONDS = '60';
const ON_PSEUDO_TERMINAL = [
  'import fcntl, os, pty, signal, struct, sys, termios',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  "    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 100, 0, 0))",
  '    os.execv(sys.argv[2], sys.argv[2:])',
  'signal.signal(signal.SIGALRM, lambda *_: os.kill(pid, signal.SIGTERM))',
  'signal.alarm(int(sys.argv[1]))',
  'chunks = []',
  'while True:',
  '    try:',
  '        data = os.read(fd, 65536)',
  '    except OSError:',
  '        break',
  '    if not data:',
  '        break',
  '    chunks.append(data)',
  'os.waitpid(pid, 0)',
  "sys.stdout.buffer.write(b''.join(chunks))",
].join('\n');
const ANSWERING_PSEUDO_TERMINAL = [
  'import fcntl, json, os, pty, select, signal, struct, sys, termios, time',
  'pid, fd = pty.fork()',
  'if pid == 0:',
  "    fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 100, 0, 0))",
  '    os.execv(sys.argv[3], sys.argv[3:])',
  'signal.signal(signal.SIGALRM, lambda *_: os.kill(pid, signal.SIGTERM))',
  'signal.alarm(int(sys.argv[1]))',
  'answers = json.loads(sys.argv[2])',
  'chunks = []',
  'unanswered = b""',
  'while True:',
  '    ready, _, _ = select.select([fd], [], [], 0.2)',
  '    if ready:',
  '        try:',
  '            data = os.read(fd, 65536)',
  '        except OSError:',
  '            break',
  '        if not data:',
  '            break',
  '        chunks.append(data)',
  '        unanswered += data',
  '    if answers and answers[0][0].encode() in unanswered:',
  '        time.sleep(0.5)',
  '        os.write(fd, answers.pop(0)[1].encode())',
  '        unanswered = b""',
  'os.waitpid(pid, 0)',
  "sys.stdout.buffer.write(b''.join(chunks))",
].join('\n');
const AT = new Date(2026, 11, 6, 9, 0, 0);
const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Place = { home: string; repo: string; env: NodeJS.ProcessEnv };

function scratchHome(): Place {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-cli-terminal-')));
  folders.push(root);
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  for (const folder of [join(home, '.config', 'spec-run'), join(repo, 'docs', 'specs'), join(root, 'notes'), bin]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(repo, 'docs', 'specs', 'ZZ-9-print-the-date.md'), '---\nid: ZZ-9\nmode: session\n---\n');
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n${standInMachineText(home)}`);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho '${sdkExpectedCliVersion()} (Claude Code)'\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return { home, repo, env: { HOME: home, PATH: '/usr/bin:/bin', SPEC_RUN_CLAUDE_PATH: join(bin, 'claude') } };
}

function readyRepository(place: Place): Place {
  mkdirSync(join(dirname(place.home), 'notes', 'Boards'), { recursive: true });
  writeFileSync(join(dirname(place.home), 'notes', 'Boards', 'Pipeline.md'), EMPTY_BOARD);
  writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), `${FILLED_HOOK}\n`);
  return place;
}

function python(): string {
  return spawnSync('/bin/sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
}

async function onTerminal(place: Place, args: string[], meanwhile?: () => void): Promise<string> {
  const child = spawn(python(), ['-I', '-c', ON_PSEUDO_TERMINAL, TERMINAL_SECONDS, process.execPath, CLI, ...args], { cwd: place.repo, env: place.env });
  let shown = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    shown += chunk;
  });
  const later = meanwhile ? setTimeout(meanwhile, 3000) : undefined;
  await once(child, 'close');
  clearTimeout(later);
  return shown;
}

async function answeredOnTerminal(place: Place, args: string[], answers: readonly (readonly [string, string])[]): Promise<string> {
  const child = spawn(python(), ['-I', '-c', ANSWERING_PSEUDO_TERMINAL, TERMINAL_SECONDS, JSON.stringify(answers), process.execPath, CLI, ...args], { cwd: place.repo, env: place.env });
  let shown = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    shown += chunk;
  });
  await once(child, 'close');
  return shown;
}

function outsideViewFrames(shown: string): string {
  return shown
    .split(VIEW_FRAME_ON)
    .map((part, index) => (index === 0 ? part : part.slice(Math.max(0, part.indexOf(VIEW_FRAME_OFF)))))
    .join('');
}

function afterLastView(shown: string): string {
  return shown.slice(Math.max(0, shown.lastIndexOf(VIEW_FRAME_OFF)));
}

function lastView(shown: string): string {
  return shown.slice(Math.max(0, shown.lastIndexOf(VIEW_FRAME_ON)));
}

function count(shown: string, part: string): number {
  return shown.split(part).length - 1;
}

function longestLine(place: Place, args: string[]): string {
  const { stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd: place.repo, env: place.env, encoding: 'utf8' });
  return `${stdout}${stderr}`.split('\n').reduce((longest, line) => (line.length > longest.length ? line : longest), '');
}

function unknownKeyHome(): Place {
  const place = scratchHome();
  appendFileSync(join(place.home, '.config', 'spec-run', 'config.yaml'), `${UNKNOWN_KEY}: 1\n`);
  return place;
}

const UNKNOWN_KEY = 'aSettingThatNoPartOfTheConfigurationSchemaKnows';

const HOOK_ASKS_ONE_LINE = ['# Specs', '', '## Project hook', '', '- **ID prefix:** ZZ', '- **Contract regeneration:** <ask the owner: the command that regenerates anything generated, or none>'].join('\n');

const FILLED = 'project hook filled';

const FILLED_HOOK = ['# Specs', '', '## Project hook', '', '- **ID prefix:** ZZ'].join('\n');

const TERMINAL_SEQUENCE = new RegExp(`${'\u001b'}(?:\\[[0-9;?<>=]*[ -/]*[@-~]|\\][^${'\u0007'}]*${'\u0007'})`, 'g');

function plainText(shown: string): string {
  return shown.replace(TERMINAL_SEQUENCE, '');
}

const COLOUR_CODE = new RegExp(`${'\u001b'}\\[(?:\\d+;)*(?:3[1-7]|9[0-7])m`, 'g');

const ENDED_LINE = `${progressLine({ at: AT, specId: 'ZZ-9', actor: 'analyst', step: 'work', what: 'ended: cost $0.50' })}\n`;

function colourCodes(shown: string): string[] {
  return shown.match(COLOUR_CODE) ?? [];
}

function startedLog(place: Place): string {
  const log = progressLogPath(join(place.home, '.local', 'state', 'spec-run'), 'ZZ-9');
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, `${progressLine({ at: AT, specId: 'ZZ-9', actor: 'analyst', step: 'work', what: 'started: session s-1' })}\n`);
  return log;
}

describe('cli on a terminal', () => {
  it('view: on a terminal, status, config, vault keep their own output, watch shows the inline view, and start prints its result after it', async () => {
    const place = scratchHome();
    const started = readyRepository(scratchHome());
    const log = progressLogPath(join(place.home, '.local', 'state', 'spec-run'), 'ZZ-9');
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, `${progressLine({ at: AT, specId: 'ZZ-9', actor: 'analyst', step: 'work', what: 'started: session s-1' })}\n`);
    const ended = progressLine({ at: AT, specId: 'ZZ-9', actor: 'analyst', step: 'work', what: 'ended: cost $0.50' });
    const [status, check, notes, watch, start] = await Promise.all([
      onTerminal(place, ['status']),
      onTerminal(place, ['config', 'check']),
      onTerminal(place, ['config', 'set', 'notes.folder', join(place.home, 'other-notes')]),
      onTerminal(place, ['watch', 'ZZ-9', '--actor', 'analyst', '--until-end'], () => appendFileSync(log, `${ended}\n`)),
      onTerminal(started, ['start', 'ZZ-9']),
    ]);
    expect(afterLastView(start)).toContain('ZZ-9: this spec runs in the session flow (mode: session)');
    expect(status).toContain('no runs');
    expect(check).toContain('config: ok:');
    expect(notes).toContain('config set:');
    for (const shown of [status, check, notes]) expect(shown).not.toContain(VIEW_FRAME_ON);
    expect(start).not.toContain(ALT_SCREEN_ON);
    expect(count(watch, ALT_SCREEN_ON)).toBe(0);
    expect(count(watch, VIEW_FRAME_ON)).toBeGreaterThanOrEqual(1);
    expect(watch.indexOf(VIEW_FRAME_OFF)).toBeGreaterThan(watch.indexOf(VIEW_FRAME_ON));
    expect(stripTerminalSequences(watch)).toContain('09:00 analyst started');
  }, 120_000);

  it('view roles on a terminal: watch names a slice by its developer number and a critique by the actor it criticises', async () => {
    const place = scratchHome();
    const log = progressLogPath(join(place.home, '.local', 'state', 'spec-run'), 'ZZ-9');
    mkdirSync(dirname(log), { recursive: true });
    const critic = progressLine({ at: AT, specId: 'ZZ-9', actor: 'architect', step: 'critique', what: 'started: session s-2' });
    const slice = progressLine({ at: AT, specId: 'ZZ-9', actor: 'developer', slice: 'S2', step: 'work', what: 'started: session s-3' });
    writeFileSync(log, `${critic}\n${slice}\n`);

    const watch = await onTerminal(place, ['watch', 'ZZ-9', '--until-end']);

    const shown = stripTerminalSequences(watch);
    expect([shown.includes('09:00 critic of architect started'), shown.includes('09:00 developer 2 started')]).toEqual([true, true]);
  }, 120_000);

  it('no colour: under NO_COLOR the watch view on a terminal draws no colour, and without it the view draws colour', async () => {
    const plain = scratchHome();
    const coloured = scratchHome();
    const plainLog = startedLog(plain);
    const colouredLog = startedLog(coloured);
    const watch = ['watch', 'ZZ-9', '--actor', 'analyst', '--until-end'];

    const [plainShown, colouredShown] = await Promise.all([
      onTerminal({ ...plain, env: { ...plain.env, NO_COLOR: '1' } }, watch, () => appendFileSync(plainLog, ENDED_LINE)),
      onTerminal(coloured, watch, () => appendFileSync(colouredLog, ENDED_LINE)),
    ]);

    expect(colourCodes(colouredShown).length).toBeGreaterThan(0);
    expect(colourCodes(plainShown)).toEqual([]);
  }, 120_000);

  it('hook round on a terminal: start shows the filled line inside the run view and writes no line over it', async () => {
    const place = scratchHome();
    writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), `${HOOK_ASKS_ONE_LINE}\n`);

    const shown = await answeredOnTerminal(place, ['start', 'ZZ-9'], [
      ['Stop and write nothing', '\r'],
      ['Enter keeps', '\r'],
    ]);

    expect({ shown: plainText(shown).includes(FILLED), outside: plainText(outsideViewFrames(shown)).includes(FILLED) }).toEqual({ shown: true, outside: false });
  }, 120_000);

  it('hook round on a terminal: new --no-start closes the run view at its end and leaves the spec lines on the screen', async () => {
    const place = scratchHome();
    writeFileSync(join(place.repo, 'docs', 'specs', 'README.md'), `${HOOK_ASKS_ONE_LINE}\n`);
    mkdirSync(join(dirname(place.home), 'notes', 'Boards'), { recursive: true });
    writeFileSync(join(dirname(place.home), 'notes', 'Boards', 'Pipeline.md'), EMPTY_BOARD);

    const shown = await answeredOnTerminal(place, ['new', '--no-start', 'Print the date'], [
      ['Stop and write nothing', '\r'],
      ['Enter keeps', '\r'],
    ]);

    expect(count(shown, VIEW_FRAME_ON)).toBeGreaterThan(0);
    expect(plainText(lastView(shown))).toContain('next: spec-run start');
  }, 120_000);

  it('screen lines: on a terminal, completion and a --json call print and warn each line whole', async () => {
    const place = scratchHome();
    const broken = unknownKeyHome();
    const whole = [longestLine(place, ['completion', 'zsh']), longestLine(place, ['access', 'qa', '--json']), longestLine(broken, ['access', 'qa', '--json'])];

    const shown = await Promise.all([onTerminal(place, ['completion', 'zsh']), onTerminal(place, ['access', 'qa', '--json']), onTerminal(broken, ['access', 'qa', '--json'])]);

    expect(whole.map((line) => line.length > 100)).toEqual([true, true, true]);
    expect(whole[2]).toContain(UNKNOWN_KEY);
    expect(shown.map((text, index) => text.replaceAll('\r\n', '\n').includes(whole[index] ?? ''))).toEqual([true, true, true]);
  }, 120_000);
});
