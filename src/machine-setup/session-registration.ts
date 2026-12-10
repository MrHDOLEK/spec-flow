import { lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lastLine, type MachineContext, onPath, runTool, toolProject } from './machine-context.ts';
import { machineSettings, missingPlace } from './machine-reports.ts';
import { CLAUDE_FOLDER } from '#adapters/agent-accounts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

export const LAUNCHER = '.local/bin/spec-run';
const SERVER_NAME = 'spec-run';

function launcher(context: MachineContext): string {
  return join(context.home, LAUNCHER);
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

function launcherTarget(context: MachineContext): string {
  return join(toolProject(context), 'bin', 'spec-run');
}

function runsThisProject(path: string, target: string): boolean {
  if (lstatSync(path).isSymbolicLink()) return readlinkSync(path) === target;
  return readFileSync(path, 'utf8').includes(`"${target}"`);
}

function launcherState(context: MachineContext): PartState {
  const path = launcher(context);
  if (!exists(path)) return wanting(`missing: ${path}`);
  const target = launcherTarget(context);
  if (runsThisProject(path, target)) return done(path);
  return wanting(`${path} runs another copy of spec-run, not ${target}; remove it, then run spec-run install again`);
}

export const launcherPart: SetupPart = {
  name: 'launcher',
  check: launcherState,
  install: (context, state) => {
    const path = launcher(context);
    if (state.ok || exists(path)) return state;
    const target = launcherTarget(context);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path);
    return done(`linked ${path} to ${target}`);
  },
};

function claudeHome(folder: string, context: MachineContext): { folder: string; env: Record<string, string> } {
  return folder === join(context.home, CLAUDE_FOLDER) ? { folder, env: {} } : { folder, env: { CLAUDE_CONFIG_DIR: folder } };
}

function registered(context: MachineContext, claude: string): PartState {
  const folder = machineSettings(context).claudeHome;
  if (folder === undefined) return missingPlace('claudeHome');
  const home = claudeHome(folder, context);
  const result = runTool(context, claude, ['mcp', 'get', SERVER_NAME], { env: home.env });
  return result.code === 0 ? done(`${SERVER_NAME} registered in ${home.folder}`) : wanting(`${SERVER_NAME} not registered in ${home.folder}`);
}

export const mcpPart: SetupPart = {
  name: 'mcp',
  check: (context) => {
    const claude = onPath(context, 'claude');
    return claude ? registered(context, claude) : wanting('claude is not on PATH');
  },
  install: (context, state) => {
    const claude = onPath(context, 'claude');
    const folder = machineSettings(context).claudeHome;
    if (state.ok || !claude || folder === undefined) return state;
    const home = claudeHome(folder, context);
    const result = runTool(context, claude, ['mcp', 'add', '--scope', 'user', SERVER_NAME, '--', launcher(context), 'mcp'], { env: home.env });
    if (result.code !== 0) return wanting(`claude mcp add ended with ${result.code}: ${lastLine(result.output)}`);
    return registered(context, claude);
  },
};
