import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkInstalledCli,
  compareCliVersion,
  installedCliPath,
  parseCliVersion,
  sdkExpectedCliVersion,
} from './cli-version.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';

const stubFolders: string[] = [];

afterAll(() => {
  for (const folder of stubFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function stubClaude(versionLine: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-version-'));
  stubFolders.push(folder);
  const path = join(folder, 'claude');
  writeFileSync(path, `#!/bin/sh\necho '${versionLine}'\n`);
  chmodSync(path, 0o755);
  return path;
}

describe('version', { timeout: PROCESS_TEST_MS }, () => {
  it('version: the same version as the SDK expects passes', () => {
    expect(compareCliVersion('2.1.335', '2.1.335')).toEqual({ kind: 'ok' });
  });

  it('version: an older patch than the SDK expects is refused, naming both versions', () => {
    const verdict = compareCliVersion('2.1.334', '2.1.335');
    expect(verdict.kind).toBe('refused');
    expect(verdict.kind === 'refused' && verdict.message).toBe(
      'refused: claude 2.1.334 is older than 2.1.335, the version the agent SDK expects. Update claude.',
    );
  });

  it('version: a different minor is refused, newer or older', () => {
    for (const installed of ['2.2.0', '2.0.400']) {
      const verdict = compareCliVersion(installed, '2.1.335');
      expect(verdict.kind).toBe('refused');
      expect(verdict.kind === 'refused' && verdict.message).toBe(
        `refused: claude ${installed} differs in major or minor from 2.1.335, the version the agent SDK expects. Update the SDK in workflow/spec-run.`,
      );
    }
  });

  it('version: a different major is refused', () => {
    expect(compareCliVersion('3.1.335', '2.1.335').kind).toBe('refused');
    expect(compareCliVersion('1.1.335', '2.1.335').kind).toBe('refused');
  });

  it('version: a newer patch passes with a warning', () => {
    expect(compareCliVersion('2.1.340', '2.1.335')).toEqual({
      kind: 'warning',
      message: 'warning: claude 2.1.340 is newer than 2.1.335, the version the agent SDK expects',
    });
  });

  it('version: an unreadable version is refused', () => {
    expect(compareCliVersion('', '2.1.335')).toEqual({
      kind: 'refused',
      message: 'refused: claude printed no version, the agent SDK expects 2.1.335',
    });
  });

  it("version: reads the number from the CLI's --version line", () => {
    expect(parseCliVersion('2.1.335 (Claude Code)\n')).toBe('2.1.335');
    expect(parseCliVersion('no version here')).toBe('');
  });

  it("version: reads the CLI version the installed SDK expects from the SDK's package", () => {
    expect(sdkExpectedCliVersion()).toBe('2.1.335');
  });

  it('version: the installed CLI is ~/.local/bin/claude', () => {
    expect(installedCliPath('/Users/someone')).toBe('/Users/someone/.local/bin/claude');
  });

  it('version: checks a stub CLI against the expected version', async () => {
    expect(await checkInstalledCli(stubClaude('2.1.335 (Claude Code)'), '2.1.335')).toEqual({ kind: 'ok' });
    expect((await checkInstalledCli(stubClaude('2.1.330 (Claude Code)'), '2.1.335')).kind).toBe('refused');
    expect((await checkInstalledCli(stubClaude('2.1.336 (Claude Code)'), '2.1.335')).kind).toBe('warning');
  });

  it('version: a CLI that does not start is refused', async () => {
    expect(await checkInstalledCli('/nonexistent/claude', '2.1.335')).toEqual({
      kind: 'refused',
      message: 'refused: claude at /nonexistent/claude did not start, the agent SDK expects 2.1.335',
    });
  });
});
