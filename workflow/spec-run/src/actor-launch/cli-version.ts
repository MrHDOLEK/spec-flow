import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

export type CliVersionVerdict =
  | { kind: 'ok' }
  | { kind: 'warning'; message: string }
  | { kind: 'refused'; message: string };

const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';
const VERSION_PATTERN = /(\d+)\.(\d+)\.(\d+)/;

type Version = { major: number; minor: number; patch: number };

function toVersion(text: string): Version | undefined {
  const match = VERSION_PATTERN.exec(text);
  if (!match) return undefined;
  const [, major, minor, patch] = match;
  return { major: Number(major), minor: Number(minor), patch: Number(patch) };
}

export function parseCliVersion(output: string): string {
  return VERSION_PATTERN.exec(output)?.[0] ?? '';
}

export function compareCliVersion(installed: string, expected: string): CliVersionVerdict {
  const have = toVersion(installed);
  const want = toVersion(expected);
  if (!have || !want) {
    return { kind: 'refused', message: `refused: claude printed no version, the agent SDK expects ${expected}` };
  }
  const expectedBy = `${expected}, the version the agent SDK expects`;
  if (have.major !== want.major || have.minor !== want.minor) {
    return {
      kind: 'refused',
      message: `refused: claude ${installed} differs in major or minor from ${expectedBy}. Update the SDK in workflow/spec-run.`,
    };
  }
  if (have.patch < want.patch) {
    return { kind: 'refused', message: `refused: claude ${installed} is older than ${expectedBy}. Update claude.` };
  }
  if (have.patch > want.patch) {
    return { kind: 'warning', message: `warning: claude ${installed} is newer than ${expectedBy}` };
  }
  return { kind: 'ok' };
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
