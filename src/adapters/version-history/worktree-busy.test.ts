import { type ChildProcess, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, onTestFinished } from 'vitest';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { worktreeBusy } from './worktree-place.ts';

const NO_LISTER = 'spec-run-no-such-lister';
const SYSTEM_TAIL = '/usr/bin/tail';

type Scene = { root: string; worktree: string; folders: string };

function scene(): Scene {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-busy-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const worktree = join(root, 'repo-ZZ-1');
  mkdirSync(join(worktree, 'src'), { recursive: true });
  mkdirSync(join(root, 'elsewhere'));
  return { root, worktree, folders: join(root, 'proc') };
}

function processFolder(folders: string, pid: string, cwd: string, command = 'zsh'): string {
  const folder = join(folders, pid);
  mkdirSync(join(folder, 'fd'), { recursive: true });
  symlinkSync(cwd, join(folder, 'cwd'));
  writeFileSync(join(folder, 'comm'), `${command}\n`);
  return folder;
}

function lister(root: string, body: string): string {
  const path = join(root, 'stand-in-lister');
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function refusal(worktree: string, listerName: string, folders: string): { refused: string } {
  return { refused: `worktree left: ${worktree}, because ${listerName} does not work and ${folders} cannot be read, so no check shows whether a process uses it` };
}

async function heldOpen(file: string, cwd: string): Promise<ChildProcess> {
  writeFileSync(file, 'held\n');
  const holder = spawn(SYSTEM_TAIL, ['-f', file], { cwd, stdio: 'ignore' });
  onTestFinished(async () => {
    if (holder.exitCode !== null || holder.signalCode !== null) return;
    const exited = new Promise((resolve) => holder.once('exit', resolve));
    holder.kill('SIGKILL');
    await exited;
  });
  await sleep(500);
  return holder;
}

describe('worktree busy', { timeout: PROCESS_TEST_MS }, () => {
  it('worktree busy: with no lister and no process folders it refuses, never an empty list', () => {
    const { worktree, folders } = scene();

    const use = worktreeBusy(worktree, NO_LISTER, folders);

    expect(use).toEqual(refusal(worktree, NO_LISTER, folders));
  });

  it('worktree busy: with no lister and process folders it cannot list, it refuses', () => {
    const { root, worktree } = scene();
    const folders = join(root, 'proc-file');
    writeFileSync(folders, 'not a folder');

    const use = worktreeBusy(worktree, NO_LISTER, folders);

    expect(use).toEqual(refusal(worktree, NO_LISTER, folders));
  });

  it('worktree busy: with no lister it reads the working folder of each process from the process folders', () => {
    const { root, worktree, folders } = scene();
    processFolder(folders, '4242', join(worktree, 'src'));
    processFolder(folders, '4343', join(root, 'elsewhere'));
    processFolder(folders, '4444', `${worktree}-other`);
    processFolder(folders, 'self', worktree);

    const use = worktreeBusy(worktree, NO_LISTER, folders);

    expect(use).toEqual({ busy: [{ pid: 4242, command: 'zsh' }] });
  });

  it.each([
    ['a lister killed by a signal', 'kill -KILL $$'],
    ['a lister that fails with no list', 'exit 1'],
  ])('worktree busy: %s counts as no lister, so the process folders decide', (_case, body) => {
    const { root, worktree, folders } = scene();
    processFolder(folders, '4242', worktree);

    const use = worktreeBusy(worktree, lister(root, body), folders);

    expect(use).toEqual({ busy: [{ pid: 4242, command: 'zsh' }] });
  });

  it('worktree busy: a lister that fails but prints its list is believed', () => {
    const { root, worktree, folders } = scene();
    const printing = lister(root, `printf 'p4242\\nczsh\\nfcwd\\nn${worktree}/src\\np4343\\ncnode\\nfcwd\\nn${root}/elsewhere\\n'\nexit 1`);

    const use = worktreeBusy(worktree, printing, folders);

    expect(use).toEqual({ busy: [{ pid: 4242, command: 'zsh' }] });
  });

  it('worktree busy: a process with an open file under the worktree counts', async () => {
    const { root, worktree } = scene();
    const holder = await heldOpen(join(worktree, 'src', 'log.txt'), join(root, 'elsewhere'));

    const use = worktreeBusy(worktree);

    expect(use).toEqual({ busy: expect.arrayContaining([{ pid: holder.pid, command: 'tail' }]) });
  });

  it('worktree busy: a check started from inside the worktree does not name its own lister', () => {
    const { worktree } = scene();
    const started = process.cwd();
    process.chdir(worktree);
    onTestFinished(() => process.chdir(started));

    const use = worktreeBusy(worktree);

    expect(use).toEqual({ busy: [] });
  });

  it('worktree busy: a holder under the real path counts when the path given is a link to it', async () => {
    const { root, worktree } = scene();
    const linked = join(root, 'linked-ZZ-1');
    symlinkSync(worktree, linked);
    const holder = await heldOpen(join(worktree, 'src', 'log.txt'), join(root, 'elsewhere'));

    const use = worktreeBusy(linked);

    expect(use).toEqual({ busy: expect.arrayContaining([{ pid: holder.pid, command: 'tail' }]) });
  });

  it('worktree busy: with no lister a link in the fd folder counts', () => {
    const { root, worktree, folders } = scene();
    const folder = processFolder(folders, '4242', join(root, 'elsewhere'), 'tail');
    symlinkSync(join(root, 'elsewhere'), join(folder, 'fd', '0'));
    symlinkSync(join(worktree, 'src', 'log.txt'), join(folder, 'fd', '3'));
    processFolder(folders, '4343', join(root, 'elsewhere'), 'node');

    const use = worktreeBusy(worktree, NO_LISTER, folders);

    expect(use).toEqual({ busy: [{ pid: 4242, command: 'tail' }] });
  });

  it('worktree busy: each holder carries its command', () => {
    const { root, worktree, folders } = scene();
    const listing = [
      'p4242',
      'czsh',
      'fcwd',
      `n${worktree}`,
      'p4250',
      'cnode',
      'fcwd',
      `n${root}/elsewhere`,
      'f12',
      `n${worktree}/src/a.ts`,
      'f13',
      `n${worktree}/src/b.ts`,
      'p4260',
      'cvim',
      'f4',
      `n${worktree}-other/notes.md`,
    ].join('\\n');
    const printing = lister(root, `printf '${listing}\\n'`);

    const use = worktreeBusy(worktree, printing, folders);

    expect(use).toEqual({ busy: [{ pid: 4242, command: 'zsh' }, { pid: 4250, command: 'node' }] });
  });
});
