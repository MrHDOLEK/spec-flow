import { modeNamed, pathInside, type PermissionMode, unknownMode } from '#engine/rules';
import { type AgentProfile, BROWSER_SERVER_NAME, type MachineFacts, type ModeName } from '#engine/values';
import {
  type ClaudeHomeFacts,
  type ConfiguredServer,
  FLOW_SERVER_NAME,
  missingPlugins,
  missingSkills,
  type ModeLists,
  type PlannedOptions,
  type PlannedServer,
  secretReadPlace,
  unconfiguredServer,
} from '../values/index.ts';
import { META_TOOLS } from './call-decision.ts';
import { DEFAULT_PERMISSIONS } from './permission-defaults.ts';
import { plannedSandbox } from './profile-sandbox.ts';
import { sandboxKindRefusal } from './sandbox-kind-refusal.ts';
import { sandboxReachRefusal } from './sandbox-reach.ts';

export type OptionsInput = {
  profile: AgentProfile;
  home: string;
  claudeHome: string;
  claudeFacts: ClaudeHomeFacts;
  heldSkills: readonly string[];
  policyPaths: readonly string[];
  secretPaths: readonly string[];
  servers: Readonly<Record<string, ConfiguredServer>>;
  servesBrowser: boolean;
  definition: ModeLists<PermissionMode>;
  sshAgentSocket?: string | undefined;
  permissionMode?: ModeName | undefined;
  machine: MachineFacts;
};

const ANY_DEPTH = '**';

function absoluteRule(path: string): string {
  return `/${path}`;
}

export function pathDenies(secretPaths: readonly string[], policyPaths: readonly string[]): string[] {
  const forms = (path: string) => [absoluteRule(path), `${absoluteRule(path)}/${ANY_DEPTH}`];
  return [
    ...secretPaths.flatMap((path) => forms(path).flatMap((form) => [`Read(${form})`, `Edit(${form})`, `Write(${form})`])),
    ...policyPaths.flatMap((path) => forms(path).flatMap((form) => [`Edit(${form})`, `Write(${form})`])),
  ];
}

function plannedServer(input: OptionsInput, name: string): PlannedServer | undefined {
  if (name === FLOW_SERVER_NAME) return { name, source: 'flow' };
  if (name === BROWSER_SERVER_NAME) return input.servesBrowser ? { name, source: 'browser' } : undefined;
  return input.servers[name] === undefined ? undefined : { name, source: 'configured' };
}

function plannedServers(input: OptionsInput): PlannedServer[] | string {
  const chosen: PlannedServer[] = [];
  for (const name of input.profile.toolServers) {
    const server = plannedServer(input, name);
    if (server === undefined) return unconfiguredServer(name);
    chosen.push(server);
  }
  return chosen;
}

function enabledHomePlugins(settings: Readonly<Record<string, unknown>>): string[] {
  const enabled = settings.enabledPlugins;
  if (typeof enabled !== 'object' || enabled === null) return [];
  return Object.entries(enabled as Record<string, unknown>).flatMap(([name, on]) => (on === true ? [name] : []));
}

function pluginChoice(input: OptionsInput): Record<string, boolean> | string {
  const installed = new Set(input.claudeFacts.plugins.map((plugin) => plugin.name));
  const missing = input.profile.plugins.filter((name) => !installed.has(name));
  if (missing.length > 0) return missingPlugins(missing, input.claudeHome);
  const listed = new Set(input.profile.plugins);
  return Object.fromEntries([
    ...enabledHomePlugins(input.claudeFacts.settings)
      .filter((name) => !listed.has(name))
      .map((name) => [name, false] as const),
    ...input.profile.plugins.map((name) => [name, true] as const),
  ]);
}

const PLUGIN_SKILL_MARK = ':';
const PLUGIN_SOURCE_MARK = '@';

function skillHeld(input: OptionsInput, skill: string): boolean {
  const [plugin, name] = skill.split(PLUGIN_SKILL_MARK);
  if (name === undefined) return input.heldSkills.includes(skill);
  return input.profile.plugins.some((listed) => listed.split(PLUGIN_SOURCE_MARK)[0] === plugin);
}

function skillRefusal(input: OptionsInput): string | undefined {
  const missing = input.profile.skills.filter((skill) => !skillHeld(input, skill));
  return missing.length > 0 ? missingSkills(missing) : undefined;
}

function readSecretRefusal(input: OptionsInput): string | undefined {
  for (const place of input.profile.sandbox.read) {
    const secret = input.secretPaths.find((path) => pathInside(path, place));
    if (secret !== undefined) return secretReadPlace(place, secret);
  }
  return undefined;
}

export function plannedOptions(input: OptionsInput): PlannedOptions | { refused: string } {
  const { profile, definition } = input;
  const name = input.permissionMode ?? DEFAULT_PERMISSIONS.start;
  const mode = modeNamed(definition.permissions, name);
  if (mode === undefined) return { refused: unknownMode(definition, name) };
  const asRoot = mode.refusal(input.machine);
  if (asRoot !== undefined) return { refused: asRoot };
  const kindRefusal = sandboxKindRefusal(profile, input.machine);
  if (kindRefusal !== undefined) return { refused: kindRefusal };
  const readsSecret = readSecretRefusal(input);
  if (readsSecret !== undefined) return { refused: readsSecret };
  const reach = sandboxReachRefusal({ domains: profile.sandbox.domains, allow: profile.allow, home: input.claudeFacts.settings });
  if (reach !== undefined) return { refused: reach };
  const servers = plannedServers(input);
  if (typeof servers === 'string') return { refused: servers };
  const enabledPlugins = pluginChoice(input);
  if (typeof enabledPlugins === 'string') return { refused: enabledPlugins };
  const skillsMissing = skillRefusal(input);
  if (skillsMissing !== undefined) return { refused: skillsMissing };
  return {
    launch: mode.launch,
    tools: [...new Set([...profile.tools, ...META_TOOLS])],
    denies: [...profile.deny, ...pathDenies(input.secretPaths, input.policyPaths)],
    enabledPlugins,
    servers,
    sandbox: plannedSandbox({
      sandbox: profile.sandbox,
      home: input.home,
      claudeHome: input.claudeHome,
      secretPaths: input.secretPaths,
      policyPaths: input.policyPaths,
      sshAgentSocket: input.sshAgentSocket,
    }),
  };
}
