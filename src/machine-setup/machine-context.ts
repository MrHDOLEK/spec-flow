import { spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { INSTALL_ROOT } from '#lib/install-root';
import { machineSystem, type MachineSystem, OSRELEASE_FILE } from './machine-system.ts';
import { terminalAnswer } from './terminal-question.ts';

export const TOOL_REPOSITORY = INSTALL_ROOT;

export type MachineContext = {
  home: string;
  repository: string;
  env: Environment;
  nodeVersion: string;
  browserInstaller: string;
  system: MachineSystem;
  ask?: (question: string, choices: readonly string[]) => string | undefined;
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
    ...(process.stdin.isTTY ? { ask: terminalAnswer } : {}),
    print,
  };
}
