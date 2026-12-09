import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { CallFactsReader, GitOverrides } from '../../processes/spec-flow/values/index.ts';

export type GitRead = (cwd: string, args: readonly string[], overrides?: GitOverrides) => string | undefined;

const SAID_LINES = 2;

function realPath(path: string): string {
  let existing = path;
  const missing: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(existing), ...missing.reverse());
    } catch {
      const parent = dirname(existing);
      if (parent === existing) return path;
      missing.push(basename(existing));
      existing = parent;
    }
  }
}

function realFolder(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return resolve(folder);
  }
}

function fileText(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
}

function commitCheck(script: string, message: string, cwd: string): string | undefined {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-commit-'));
  const file = join(folder, 'COMMIT_EDITMSG');
  const check = join(folder, 'commit-msg');
  writeFileSync(file, `${message}\n`);
  writeFileSync(check, script);
  try {
    execFileSync('/bin/sh', [check, file], { cwd, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
    return undefined;
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? '';
    return stderr
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .slice(0, SAID_LINES)
      .join(' ');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function systemCallFacts(gitText: GitRead): CallFactsReader {
  return { realPath, realFolder, exists: existsSync, fileText, gitText, commitCheck };
}
