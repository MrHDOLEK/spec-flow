import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { INSTALL_ROOT } from '#lib/install-root';
import { machineSystem, type MachineSystem, OSRELEASE_FILE } from './machine-system.ts';
import { terminalAnswer } from './terminal-question.ts';

export const TOOL_REPOSITORY = INSTALL_ROOT;

export type WindowsCalls = { fixedShell: string; limitMs: number };

const WINDOWS_CALLS: WindowsCalls = { fixedShell: '/mnt/c/Windows/System32/cmd.exe', limitMs: 15_000 };

export type MachineContext = {
  home: string;
  repository: string;
  env: Environment;
  nodeVersion: string;
  browserInstaller: string;
  system: MachineSystem;
  windowsCalls: WindowsCalls;
  ask?: (question: string, choices: readonly string[]) => string | undefined;
  print(line: string): void;
};

export type ToolResult = { code: number; output: string };

export function toolProject(context: MachineContext): string {
  return context.repository;
}

export function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function onPath(context: MachineContext, name: string): string | undefined {
  return (context.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((folder) => join(folder, name))
    .find(runnable);
}

export function runTool(context: MachineContext, path: string, args: string[], options: { cwd?: string; env?: Environment; limitMs?: number } = {}): ToolResult {
  const result = spawnSync(path, args, { cwd: options.cwd ?? context.home, env: { ...context.env, ...options.env }, encoding: 'utf8', timeout: options.limitMs });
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
    system: machineSystem(process.platform, OSRELEASE_FILE),
    windowsCalls: WINDOWS_CALLS,
    ...(process.stdin.isTTY ? { ask: terminalAnswer } : {}),
    print,
  };
}
