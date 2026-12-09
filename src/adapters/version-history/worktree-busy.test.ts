import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { worktreeBusy } from './worktree-place.ts';

const NO_LISTER = 'spec-run-no-such-lister';

type Scene = { root: string; worktree: string; folders: string };

function scene(): Scene {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-busy-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const worktree = join(root, 'repo-ZZ-1');
  mkdirSync(join(worktree, 'src'), { recursive: true });
  mkdirSync(join(root, 'elsewhere'));
  return { root, worktree, folders: join(root, 'proc') };
}

function processFolder(folders: string, pid: string, cwd: string): void {
  mkdirSync(join(folders, pid), { recursive: true });
  symlinkSync(cwd, join(folders, pid, 'cwd'));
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

describe('worktree busy', () => {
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

    expect(use).toEqual({ busy: [4242] });
  });

  it.each([
    ['a lister killed by a signal', 'kill -KILL $$'],
    ['a lister that fails with no list', 'exit 1'],
  ])('worktree busy: %s counts as no lister, so the process folders decide', (_case, body) => {
    const { root, worktree, folders } = scene();
    processFolder(folders, '4242', worktree);

    const use = worktreeBusy(worktree, lister(root, body), folders);

    expect(use).toEqual({ busy: [4242] });
  });

  it('worktree busy: a lister that fails but prints its list is believed', () => {
    const { root, worktree, folders } = scene();
    const printing = lister(root, `printf 'p4242\\nn${worktree}/src\\np4343\\nn${root}/elsewhere\\n'\nexit 1`);

    const use = worktreeBusy(worktree, printing, folders);

    expect(use).toEqual({ busy: [4242] });
  });
});
