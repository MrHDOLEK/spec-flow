import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compareCliVersion, parseCliVersion, sdkExpectedCliVersion } from '#adapters/coding-agent';
import { loadConfiguration, machinePlacesRefusal, placedMachine } from '#adapters/settings-files';
import { configureFilePath } from '#adapters/secret-store';
import { xdgFolders } from '#lib/xdg-folders';
import { type MachineContext, onPath, runTool, toolProject } from './machine-context.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

const READABLE_BY_OTHERS = 0o077;

function wantedNode(context: MachineContext): string {
  return `v${readFileSync(join(toolProject(context), '.nvmrc'), 'utf8').trim()}`;
}

export const nodePart: SetupPart = {
  name: 'node',
  check: (context) => {
    const wanted = wantedNode(context);
    return context.nodeVersion === wanted ? done(wanted) : wanting(`${context.nodeVersion}, wanted ${wanted}`);
  },
};

type Machine = NonNullable<ReturnType<typeof userConfiguration>['machine']>;

export function machineSettings(context: MachineContext): Machine {
  const { machine } = loadConfiguration({ home: context.home, cwd: '/', env: context.env }, { withoutRepository: true }).configuration;
  return placedMachine(machine, context.home);
}

export function missingPlace(key: keyof Machine): PartState {
  return wanting(machinePlacesRefusal([`machine.${key}`]));
}

export const claudePart: SetupPart = {
  name: 'claude',
  check: (context) => {
    const claude = machineSettings(context).claudeProgram;
    if (claude === undefined) return missingPlace('claudeProgram');
    if (!existsSync(claude)) return wanting(`missing: ${claude}; install Claude Code, then run claude once and log in`);
    const installed = parseCliVersion(runTool(context, claude, ['--version']).output);
    const verdict = compareCliVersion(installed, sdkExpectedCliVersion());
    if (verdict.kind === 'refused') return wanting(`${claude}: ${verdict.message}`);
    if (verdict.kind === 'warning') return done(`${claude}: ${verdict.message}`);
    return done(`${claude} ${installed}, the version the agent SDK expects`);
  },
};

export function userConfiguration(context: MachineContext) {
  return loadConfiguration({ home: context.home, cwd: '/', env: context.env }, { withoutRepository: true, withoutEnvironment: true }).configuration;
}

function fileSecrets(context: MachineContext): PartState {
  const file = configureFilePath(xdgFolders(context.env, context.home).configuration);
  if (!existsSync(file)) return wanting(`file, ${file} missing: write NAME=value lines into it, then run chmod 600 on it`);
  if (statSync(file).mode & READABLE_BY_OTHERS) return wanting(`file, ${file} may be read by others: run chmod 600 on it`);
  return done(`file, ${file}`);
}

export const secretsPart: SetupPart = {
  name: 'secrets',
  check: (context) => {
    if (userConfiguration(context).secrets.source === 'file') return fileSecrets(context);
    const op = onPath(context, 'op');
    return op ? done(`1password, op at ${op}`) : wanting('1password, op is not on PATH');
  },
};

export const managedSettingsPart: SetupPart = {
  name: 'managed settings',
  check: (context) => {
    const paths = machineSettings(context).managedSettings;
    if (paths === undefined) return missingPlace('managedSettings');
    const found = paths.filter((path) => existsSync(path));
    if (found.length === 0) return done('no admin tier');
    return done(
      `admin tier at ${found.join(', ')}; Claude Code drops the run's managed rules, and the denies hold through disallowedTools and the callback`,
    );
  },
};

export const terminalHostsPart: SetupPart = {
  name: 'terminal hosts',
  check: (context) => done(['rex', 'hc'].map((name) => `${name} ${onPath(context, name) ?? 'not found'}`).join(', ')),
};
