import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { compareVersions, parseVersion, type Version, type VersionDifference, versionText } from '../lib/version-order/index.ts';

export type CliVersionVerdict =
  | { kind: 'ok' }
  | { kind: 'warning'; message: string }
  | { kind: 'refused'; message: string };

const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';

export function parseCliVersion(output: string): string {
  return versionText(output);
}

export function compareCliVersion(installed: string, expected: string): CliVersionVerdict {
  const have: Version | undefined = parseVersion(installed);
  const want: Version | undefined = parseVersion(expected);
  if (!have || !want) {
    return { kind: 'refused', message: `refused: claude printed no version, the agent SDK expects ${expected}` };
  }
  const expectedBy = `${expected}, the version the agent SDK expects`;
  const difference: VersionDifference | undefined = compareVersions(have, want);
  if (difference === undefined) return { kind: 'ok' };
  if (difference.part !== 'patch') {
    return {
      kind: 'refused',
      message: `refused: claude ${installed} differs in major or minor from ${expectedBy}. Update the SDK in package.json.`,
    };
  }
  if (!difference.newer) {
    return { kind: 'refused', message: `refused: claude ${installed} is older than ${expectedBy}. Update claude.` };
  }
  return { kind: 'warning', message: `warning: claude ${installed} is newer than ${expectedBy}` };
}

export function sdkExpectedCliVersion(): string {
  const entry = createRequire(import.meta.url).resolve(SDK_PACKAGE);
  const manifest = JSON.parse(readFileSync(join(dirname(entry), 'package.json'), 'utf8')) as {
    claudeCodeVersion?: string;
  };
  return manifest.claudeCodeVersion ?? '';
}

export function installedCliPath(home: string = homedir()): string {
  return join(home, '.local', 'bin', 'claude');
}

export async function checkInstalledCli(
  executable: string = installedCliPath(),
  expected: string = sdkExpectedCliVersion(),
): Promise<CliVersionVerdict> {
  try {
    const { stdout } = await promisify(execFile)(executable, ['--version'], { timeout: 30000 });
    return compareCliVersion(parseCliVersion(stdout), expected);
  } catch {
    return {
      kind: 'refused',
      message: `refused: claude at ${executable} did not start, the agent SDK expects ${expected}`,
    };
  }
}
