import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { loadConfiguration, userFile } from '#adapters/settings-files';
import { xdgFolders } from '#lib/xdg-folders';
import { type MachineContext, onPath, toolProject } from './machine-context.ts';
import { done, type PartState, type SetupPart, wanting } from './setup-part.ts';

export const HERDR_TEMPLATE = '.config/herdr-core/templates/spec-run.md';
const HERDR_TEMPLATE_SOURCE = 'config/herdr-template.md';

function userFileOf(context: MachineContext): string {
  return userFile(xdgFolders(context.env, context.home).configuration);
}

function present(path: string): PartState {
  return existsSync(path) ? done(path) : wanting(`missing: ${path}`);
}

export function starterConfiguration(context: MachineContext, source: '1password' | 'file'): string {
  const schema = relative(dirname(userFileOf(context)), join(toolProject(context), 'config', 'schema.json'));
  return [`# yaml-language-server: $schema=${schema}`, 'secrets:', `  source: ${source}`, ''].join('\n');
}

function checkedUserFile(context: MachineContext): PartState {
  const found = present(userFileOf(context));
  if (!found.ok) return found;
  loadConfiguration({ home: context.home, cwd: '/', env: context.env }, { withoutRepository: true, withoutEnvironment: true });
  return found;
}

export const configurationPart: SetupPart = {
  name: 'configuration',
  check: checkedUserFile,
  install: (context, state) => {
    if (state.ok) return state;
    const file = userFileOf(context);
    const source = onPath(context, 'op') ? '1password' : 'file';
    const text = starterConfiguration(context, source);
    loadConfiguration({ home: context.home, cwd: '/', env: context.env }, { userText: text, withoutRepository: true, withoutEnvironment: true });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text, { mode: 0o600 });
    return done(`written: ${file}, secrets from ${source}`);
  },
};

export const herdrTemplatePart: SetupPart = {
  name: 'herdr template',
  check: (context) => present(join(context.home, HERDR_TEMPLATE)),
  install: (context, state) => {
    if (state.ok) return state;
    const template = join(context.home, HERDR_TEMPLATE);
    mkdirSync(dirname(template), { recursive: true });
    copyFileSync(join(context.repository, HERDR_TEMPLATE_SOURCE), template);
    return done(`written: ${template}`);
  },
};
