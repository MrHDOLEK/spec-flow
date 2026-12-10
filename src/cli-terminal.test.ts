import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import { afterEach, describe, expect, it } from 'vitest';
import { sdkExpectedCliVersion } from '#adapters/coding-agent';
import { progressLine, progressLogPath } from '#adapters/progress-log-file';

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
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${join(root, 'notes')}\n`);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho '${sdkExpectedCliVersion()} (Claude Code)'\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  return { home, repo, env: { HOME: home, PATH: '/usr/bin:/bin', SPEC_RUN_CLAUDE_PATH: join(bin, 'claude') } };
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

function afterLastView(shown: string): string {
  return shown.slice(Math.max(0, shown.lastIndexOf(VIEW_FRAME_OFF)));
}

function count(shown: string, part: string): number {
  return shown.split(part).length - 1;
}

describe('cli on a terminal', () => {
  it('view: on a terminal, status, config, vault keep their own output, watch shows the inline view, and start prints its result after it', async () => {
    const place = scratchHome();
    const started = scratchHome();
    const log = progressLogPath(place.home, 'ZZ-9');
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
    expect(afterLastView(start)).toContain('spec-run board init');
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
});
