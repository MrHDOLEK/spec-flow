import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { INSTALL_ROOT } from '#lib/install-root';

export const TOOL_REPOSITORY = INSTALL_ROOT;

const MANAGED_PREFERENCES = '/Library/Managed Preferences';
const MANAGED_PLIST = 'com.anthropic.claudecode.plist';

export function adminSettingsPaths(user: string): string[] {
  return [
    '/Library/Application Support/ClaudeCode/managed-settings.json',
    '/Library/Application Support/ClaudeCode/managed-settings.d',
    join(MANAGED_PREFERENCES, MANAGED_PLIST),
    join(MANAGED_PREFERENCES, user, MANAGED_PLIST),
  ];
}

export type MachineContext = {
  home: string;
  repository: string;
  env: Environment;
  nodeVersion: string;
  browserInstaller: string;
  managedSettingsPaths: string[];
  print(line: string): void;
};

export type ToolResult = { code: number; output: string };

export function toolProject(context: MachineContext): string {
  return context.repository;
}

export function onPath(context: MachineContext, name: string): string | undefined {
  for (const folder of (context.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const candidate = join(folder, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return undefined;
}

export function runTool(context: MachineContext, path: string, args: string[], options: { cwd?: string; env?: Environment } = {}): ToolResult {
  const result = spawnSync(path, args, { cwd: options.cwd ?? context.home, env: { ...context.env, ...options.env }, encoding: 'utf8' });
  return { code: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? result.error.message : ''}` };
}

export function lastLine(output: string): string {
  return output.trim().split('\n').at(-1) ?? '';
}

export function processMachineContext(env: Environment, print: (line: string) => void, home: string): MachineContext {
  const repository = env.SPEC_RUN_REPOSITORY ?? TOOL_REPOSITORY;
  return {
    home,
    repository,
    env,
    nodeVersion: process.version,
    browserInstaller: join(repository, 'node_modules', '.bin', 'playwright-core'),
    managedSettingsPaths: [...adminSettingsPaths(env.USER ?? userInfo().username), ...(env.SPEC_RUN_MANAGED_SETTINGS ?? '').split(delimiter).filter(Boolean)],
    print,
  };
}
