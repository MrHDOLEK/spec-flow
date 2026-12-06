import { lstatSync, mkdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lastLine, type MachineContext, onPath, runTool, toolProject } from './machine-context.ts';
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

export const launcherPart: SetupPart = {
  name: 'launcher',
  check: (context) => (exists(launcher(context)) ? done(launcher(context)) : wanting(`missing: ${launcher(context)}`)),
  install: (context, state) => {
    if (state.ok) return state;
    const path = launcher(context);
    const target = join(toolProject(context), 'bin', 'spec-run');
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(target, path);
    return done(`linked ${path} to ${target}`);
  },
};

function claudeHome(context: MachineContext): { folder: string; env: Record<string, string> } {
  const chosen = context.env.SPEC_RUN_CLAUDE_HOME;
  return chosen ? { folder: chosen, env: { CLAUDE_CONFIG_DIR: chosen } } : { folder: join(context.home, '.claude'), env: {} };
}

function registered(context: MachineContext, claude: string): PartState {
  const home = claudeHome(context);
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
    if (state.ok || !claude) return state;
    const home = claudeHome(context);
    const result = runTool(context, claude, ['mcp', 'add', '--scope', 'user', SERVER_NAME, '--', launcher(context), 'mcp'], { env: home.env });
    if (result.code !== 0) return wanting(`claude mcp add ended with ${result.code}: ${lastLine(result.output)}`);
    return registered(context, claude);
  },
};
