import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Environment } from '../flow-contracts/actor-environment.ts';

export const TOOL_REPOSITORY = join(import.meta.dirname, '..', '..', '..', '..');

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
  managedSettingsPaths: string[];
  print(line: string): void;
};

export type ToolResult = { code: number; output: string };

export function toolProject(context: MachineContext): string {
  return join(context.repository, 'workflow', 'spec-run');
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

export function processMachineContext(env: Environment, print: (line: string) => void): MachineContext {
  return {
    home: env.HOME ?? homedir(),
    repository: env.SPEC_RUN_REPOSITORY ?? TOOL_REPOSITORY,
    env,
    nodeVersion: process.version,
    managedSettingsPaths: [...adminSettingsPaths(env.USER ?? userInfo().username), ...(env.SPEC_RUN_MANAGED_SETTINGS ?? '').split(delimiter).filter(Boolean)],
    print,
  };
}
