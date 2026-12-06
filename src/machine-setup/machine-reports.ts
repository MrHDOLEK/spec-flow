import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { compareCliVersion, installedCliPath, parseCliVersion, sdkExpectedCliVersion } from '../actor-launch/cli-version.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { configureFilePath } from '../secret-source/secret-source.ts';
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

function runClaude(context: MachineContext): string {
  return context.env.SPEC_RUN_CLAUDE_PATH ?? installedCliPath(context.home);
}

export const claudePart: SetupPart = {
  name: 'claude',
  check: (context) => {
    const claude = runClaude(context);
    if (!existsSync(claude)) return wanting(`missing: ${claude}; install Claude Code, then run claude once and log in`);
    const installed = parseCliVersion(runTool(context, claude, ['--version']).output);
    const verdict = compareCliVersion(installed, sdkExpectedCliVersion());
    if (verdict.kind === 'refused') return wanting(`${claude}: ${verdict.message}`);
    if (verdict.kind === 'warning') return done(`${claude}: ${verdict.message}`);
    return done(`${claude} ${installed}, the version the agent SDK expects`);
  },
};

function userConfiguration(context: MachineContext) {
  return loadConfiguration({ home: context.home, cwd: '/', env: {} }, { withoutRepository: true, withoutEnvironment: true }).configuration;
}

function fileSecrets(context: MachineContext): PartState {
  const file = configureFilePath(context.home);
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

function notesState(context: MachineContext): PartState {
  const { notes } = userConfiguration(context);
  if (notes.backend === 'obsidian') return done(`obsidian, vault ${notes.vault}; the plugin cli-rest-mcp must be on in Obsidian`);
  return done(`folder${notes.folder ? ` ${notes.folder}` : ''}`);
}

export const notesPart: SetupPart = { name: 'notes', check: notesState };

export const managedSettingsPart: SetupPart = {
  name: 'managed settings',
  check: (context) => {
    const found = context.managedSettingsPaths.filter((path) => existsSync(path));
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
