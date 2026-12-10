import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { modeNamed } from '#engine/rules';
import { PERMISSION_MODES } from '#processes/spec-flow/io';
import type { AgentProfile } from '#engine/values';
import { type ActorProfile, agentProfileOf } from '#processes/spec-flow/values';
import type { ActorName, RunConfiguration } from './configuration-schema.ts';
import { type EnvironmentValue, type MergedConfiguration, type MergeInput, mergeLayers } from './layer-merge.ts';
import { ConfigurationError, readLayer, type YamlLayer } from './yaml-layer.ts';
import { INSTALL_ROOT, installPath } from '#lib/install-root';
import { xdgFolders } from '#lib/xdg-folders';

export const DEFAULTS_FILE = installPath('config', 'defaults.yaml');
export const TOOL_REPOSITORY = INSTALL_ROOT;
export const REPOSITORY_FILE_NAME = '.spec-run.yaml';

export type ConfigurationPlaces = {
  home: string;
  cwd: string;
  env: Environment;
  defaultsFile?: string;
};

export type ConfigurationFiles = {
  defaults: string;
  user: string;
  repository?: string;
};

const ENVIRONMENT_LIMITS: Record<string, keyof RunConfiguration['limits']> = {
  SPEC_RUN_STALL_MINUTES: 'stallMinutes',
  SPEC_RUN_TASK_MINUTES: 'taskMinutes',
  SPEC_RUN_PERMISSION_MINUTES: 'permissionMinutes',
};

const ENVIRONMENT_PLACES: Record<string, readonly string[]> = {
  SPEC_VAULT_DIR: ['notes', 'folder'],
  SPEC_RUN_CLAUDE_HOME: ['machine', 'claudeHome'],
  SPEC_RUN_CLAUDE_PATH: ['machine', 'claudeProgram'],
};

const ENVIRONMENT_PLACE_LISTS: Record<string, readonly string[]> = {
  SPEC_RUN_MANAGED_SETTINGS: ['machine', 'managedSettings'],
};

const OBSIDIAN_ONLY_VARIABLES: readonly string[] = ['SPEC_VAULT_DIR'];

const OBSIDIAN_BACKEND: NotesBackend = 'obsidian';

type NotesBackend = RunConfiguration['notes']['backend'];

const WHOLE_NUMBER = /^[1-9][0-9]*$/;

const ENVIRONMENT_MODES: Record<string, 'start' | 'highest'> = {
  SPEC_RUN_PERMISSIONS_START: 'start',
  SPEC_RUN_PERMISSIONS_HIGHEST: 'highest',
};

export function userFile(configurationRoot: string): string {
  return join(configurationRoot, 'spec-run', 'config.yaml');
}

export function repositoryRoot(cwd: string): string | undefined {
  let folder = cwd;
  while (!existsSync(join(folder, '.git'))) {
    const parent = dirname(folder);
    if (parent === folder) return undefined;
    folder = parent;
  }
  return folder;
}

export function configurationFiles(places: ConfigurationPlaces): ConfigurationFiles {
  const root = repositoryRoot(places.cwd);
  const repository = root === undefined ? undefined : join(root, REPOSITORY_FILE_NAME);
  return {
    defaults: places.defaultsFile ?? DEFAULTS_FILE,
    user: userFile(xdgFolders(places.env, places.home).configuration),
    repository: repository !== undefined && existsSync(repository) ? repository : undefined,
  };
}

function environmentModes(env: Environment): EnvironmentValue[] {
  return Object.entries(ENVIRONMENT_MODES).flatMap(([variable, key]) => {
    const raw = env[variable];
    if (raw === undefined || raw === '') return [];
    if (modeNamed(PERMISSION_MODES, raw) === undefined) throw new ConfigurationError(`${variable}=${raw}: one of ${PERMISSION_MODES.map((mode) => mode.name).join(', ')}`);
    return [{ variable, path: ['permissions', key], value: raw }];
  });
}

export function environmentPlaces(env: Environment): EnvironmentValue[] {
  const places = Object.entries(ENVIRONMENT_PLACES).flatMap(([variable, path]) => {
    const raw = env[variable];
    return raw === undefined || raw === '' ? [] : [{ variable, path: [...path], value: raw }];
  });
  const lists = Object.entries(ENVIRONMENT_PLACE_LISTS).flatMap(([variable, path]) => {
    const value = (env[variable] ?? '').split(delimiter).filter(Boolean);
    return value.length === 0 ? [] : [{ variable, path: [...path], value }];
  });
  return [...places, ...lists];
}

export function placesForBackend(values: readonly EnvironmentValue[], notesBackend: NotesBackend): EnvironmentValue[] {
  return notesBackend === OBSIDIAN_BACKEND ? [...values] : values.filter((value) => !OBSIDIAN_ONLY_VARIABLES.includes(value.variable));
}

export function environmentValues(env: Environment): EnvironmentValue[] {
  const limits = Object.entries(ENVIRONMENT_LIMITS).flatMap(([variable, key]): EnvironmentValue[] => {
    const raw = env[variable];
    if (raw === undefined || raw === '') return [];
    if (!WHOLE_NUMBER.test(raw)) throw new ConfigurationError(`${variable}=${raw}: a whole number of minutes above 0`);
    return [{ variable, path: ['limits', key], value: Number(raw) }];
  });
  return [...limits, ...environmentModes(env), ...environmentPlaces(env)];
}

function optionalLayer(name: 'user' | 'repository', file: string | undefined, text?: string): YamlLayer | undefined {
  if (file === undefined) return undefined;
  if (text !== undefined) return readLayer(name, file, text);
  return existsSync(file) ? readLayer(name, file, readFileSync(file, 'utf8')) : undefined;
}

function placedPath(path: string, home: string): string {
  if (path === '~' || path.startsWith('~/')) return join(home, path.slice(2));
  return isAbsolute(path) ? path : join(TOOL_REPOSITORY, path);
}

export type LoadOptions = { userText?: string; withoutRepository?: boolean; withoutEnvironment?: boolean; uid?: number | undefined };

function mergedForBackend(layers: MergeInput, environment: readonly EnvironmentValue[] | undefined): MergedConfiguration {
  const merged = mergeLayers({ ...layers, ...(environment === undefined ? {} : { environment: [...environment] }) });
  if (environment === undefined) return merged;
  const kept = placesForBackend(environment, merged.configuration.notes.backend);
  return kept.length === environment.length ? merged : mergeLayers({ ...layers, environment: kept });
}

export function loadConfiguration(places: ConfigurationPlaces, options: LoadOptions = {}): MergedConfiguration & { files: ConfigurationFiles } {
  const files = configurationFiles(places);
  const layers: MergeInput = {
    defaults: readLayer('defaults', files.defaults, readFileSync(files.defaults, 'utf8')),
    user: optionalLayer('user', files.user, options.userText),
    repository: options.withoutRepository ? undefined : optionalLayer('repository', files.repository),
  };
  const merged = mergedForBackend(layers, options.withoutEnvironment ? undefined : environmentValues(places.env));
  const { configuration } = merged;
  const asRoot = modeNamed(PERMISSION_MODES, configuration.permissions.start)?.refusal({ uid: options.uid ?? process.getuid?.() });
  if (asRoot !== undefined) throw new ConfigurationError(`${merged.origins.get('permissions.start')?.at(-1)?.place ?? 'configuration'} permissions.start: ${asRoot}`);
  const commits = { ...configuration.commits, check: placedPath(configuration.commits.check, places.home) };
  return { ...merged, configuration: { ...configuration, commits }, files };
}

export function actorProfile(configuration: RunConfiguration, actor: ActorName, slice?: string): ActorProfile {
  const settings = configuration.actors[actor];
  return {
    ...settings,
    actor,
    ...(slice === undefined ? {} : { slice }),
    deny: [...new Set([...configuration.rules.deny, ...settings.deny])],
    ask: [...new Set([...configuration.rules.ask, ...settings.ask])],
    environment: [...new Set([...configuration.environment, ...settings.environment])],
    sandbox: { ...settings.sandbox, denyRead: [...new Set([...configuration.rules.denyRead, ...settings.sandbox.denyRead])] },
  };
}

export function agentProfile(configuration: RunConfiguration, actor: ActorName, slice?: string): AgentProfile {
  return agentProfileOf(actorProfile(configuration, actor, slice), configuration.sandbox.kind);
}
