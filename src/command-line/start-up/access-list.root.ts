import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Environment } from '#lib/child-environment';
import { type ActorContext, type ActorName, actorOperationsFor, DESK_KEY, DESK_OPERATION_NAMES } from '#processes/spec-flow/api';
import { type AgentProfile, BROWSER_SERVER_NAME, type ModeName, publicWebEntry, type Runner, sandboxKindOrigin, type TurnRole } from '#engine/api';
import { type ConfiguredServer, FLOW_SERVER_NAME, type LaunchPlan, type ProfileStep } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { notesPlace, runLaunchPolicy, stepPlaces } from './run-launch-policy.ts';
import { repositoryPath } from './process-wiring.root.ts';
import { homeOf } from './home-folder.ts';
import { type WiringAdapters, wiringAdapters } from './wiring-adapters.ts';
import { DESK_MODE, deskPolicy } from './desk-launch.ts';

type RunConfiguration = import('#adapters/settings-files').RunConfiguration;
type Origins = ReturnType<typeof import('#adapters/settings-files').loadConfiguration>['origins'];

type ServerEntry = { name: string; kind: string; tools?: string[] };

type SettingsDeny = { file: string; deny: string[] };

type SshKeyEntry = { name: string; fingerprint: string };

export type AccessList = {
  actor: string;
  runner: string;
  account: string;
  model?: string;
  effort?: string;
  sandbox: string;
  sandboxOrigin: string;
  permissionMode: string;
  tools: string[];
  allow: string[];
  ask: string[];
  deny: string[];
  settingsDeny: SettingsDeny[];
  write: string[];
  read: string[];
  denyRead: string[];
  denyWrite: string[];
  domains: string[];
  webFetch?: string;
  outside: string[];
  browserHosts: string[];
  servers: ServerEntry[];
  plugins: string[];
  skills: string[];
  environment: string[];
  secrets: string[];
  sshKey?: SshKeyEntry;
  refused?: string;
};

export type AccessPlace = { readonly env: Environment; readonly cwd: string };

export type AccessName = ActorName | typeof DESK_KEY;

export type LoadedAccess = AccessPlace & { readonly configuration: RunConfiguration; readonly origins: Origins };

const ROLES: Partial<Record<ActorName, TurnRole>> = { critic: 'critic', close: 'close', postmortem: 'postmortem' };
const IN_PROCESS = 'in process';
const TMP_TOKEN = '{tmp}';
const HOME_PREFIX = '~/';
const PUBLIC_KEY_SUFFIX = '.pub';
const PUBLIC_WEB_REACH = 'every public web host except git hosts';
const SHELL_LIST_KEPT = 'the shell keeps its list';
const SHELL_UNSANDBOXED = 'the shell has no sandbox';
const WEB_FETCH_RUNNER: Runner = 'claude-code';

async function accessAdapters() {
  const { browserToolNames } = await import('#adapters/agent-browser');
  const { secretSource } = await import('#adapters/secret-store');
  const { modeOptions } = await import('#adapters/coding-agent');
  return { browserToolNames, secretSource, modeOptions, wiring: await wiringAdapters() };
}

type AccessAdapters = Awaited<ReturnType<typeof accessAdapters>>;

function environmentName(entry: string): string {
  return entry.split('=')[0] ?? entry;
}

function denyRules(file: string): SettingsDeny | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const settings: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const deny = (settings as { permissions?: { deny?: unknown } }).permissions?.deny;
    const rules = Array.isArray(deny) ? deny.filter((rule): rule is string => typeof rule === 'string') : [];
    return rules.length > 0 ? { file, deny: rules } : undefined;
  } catch {
    return { file, deny: ['(not JSON)'] };
  }
}

function settingsDenies(claudeHome: string, worktree: string): SettingsDeny[] {
  const files = [join(claudeHome, 'settings.json'), join(worktree, '.claude', 'settings.json'), join(worktree, '.claude', 'settings.local.json')];
  return files.map(denyRules).filter((entry): entry is SettingsDeny => entry !== undefined);
}

function fingerprint(publicKey: string): string {
  const blob = publicKey.trim().split(/\s+/)[1] ?? '';
  return `SHA256:${createHash('sha256').update(Buffer.from(blob, 'base64')).digest('base64').replace(/=+$/, '')}`;
}

async function sshKeyEntry(name: string | undefined, configuration: RunConfiguration, env: Environment, home: string, { secretSource }: Pick<AccessAdapters, 'secretSource'>): Promise<SshKeyEntry | undefined> {
  if (name === undefined) return undefined;
  if (configuration.secrets.source !== 'file') return { name, fingerprint: 'not read: the key lives in 1Password' };
  try {
    const path = await secretSource({ kind: 'file', home, env }).secret(name);
    const keyPath = path.startsWith(HOME_PREFIX) ? join(home, path.slice(HOME_PREFIX.length)) : path;
    return { name, fingerprint: fingerprint(readFileSync(`${keyPath}${PUBLIC_KEY_SUFFIX}`, 'utf8')) };
  } catch {
    return { name, fingerprint: `not read: no ${PUBLIC_KEY_SUFFIX} file beside the key` };
  }
}

function flowTools(actor: string, role: TurnRole): string[] {
  if (actor === DESK_KEY) return [...DESK_OPERATION_NAMES];
  const context = { actor, role, step: 'work' } as ActorContext;
  return actorOperationsFor(context).map((operation) => operation.name);
}

function serverKind(config: ConfiguredServer | undefined): string {
  return config?.type ?? 'stdio';
}

async function servers(profile: AgentProfile, role: TurnRole, configured: Readonly<Record<string, ConfiguredServer>>, adapters: AccessAdapters): Promise<ServerEntry[]> {
  const entries: ServerEntry[] = [];
  for (const name of profile.toolServers) {
    if (name === FLOW_SERVER_NAME) entries.push({ name, kind: IN_PROCESS, tools: flowTools(profile.name, role) });
    else if (name === BROWSER_SERVER_NAME) entries.push({ name, kind: IN_PROCESS, tools: await adapters.browserToolNames(adapters.wiring.agentBrowser.listsEvaluate([...profile.tools, ...profile.allow])) });
    else entries.push({ name, kind: serverKind(configured[name]) });
  }
  return entries;
}

function planned(plan: LaunchPlan | { refused: string }, profile: AgentProfile) {
  if ('refused' in plan) {
    const { sandbox } = profile;
    return { deny: profile.deny, write: sandbox.write, read: sandbox.read, denyRead: sandbox.denyRead, denyWrite: sandbox.denyWrite, domains: sandbox.domains, outside: [], refused: plan.refused };
  }
  const { sandbox, denies } = plan.options;
  return {
    deny: [...denies],
    write: [...sandbox.write],
    read: [...sandbox.read],
    denyRead: [...sandbox.denyRead],
    denyWrite: [...sandbox.denyWrite],
    domains: [...sandbox.domains],
    outside: [...sandbox.outside],
  };
}

function webFetchReach({ runner, sandbox }: AgentProfile): { webFetch?: string } {
  if (runner !== WEB_FETCH_RUNNER || !sandbox.domains.some(publicWebEntry)) return {};
  return { webFetch: `${PUBLIC_WEB_REACH}; ${sandbox.kind === 'host' ? SHELL_UNSANDBOXED : SHELL_LIST_KEPT}` };
}

function accountClaudeHome(configuration: RunConfiguration, account: string, places: { home: string; defaultHome: string }, { agentAccounts }: Pick<WiringAdapters, 'agentAccounts'>): string {
  const chosen = agentAccounts.claudeAccounts(configuration.accounts, places)(account);
  return 'home' in chosen ? chosen.home : places.defaultHome;
}

function kindOrigin({ name, sandbox }: AgentProfile, origins: Origins): string {
  const key = sandbox.kindFrom === 'profile' ? `actors.${name}.sandbox.kind` : 'sandbox.kind';
  return sandboxKindOrigin(sandbox.kindFrom, origins.get(key)?.at(-1)?.place);
}

function modeText(mode: ModeName, { modeOptions }: Pick<AccessAdapters, 'modeOptions'>): string {
  const options = modeOptions(mode, specFlow);
  const skips = options.allowDangerouslySkipPermissions ? ' with allowDangerouslySkipPermissions' : '';
  return `${mode} (Claude Code permissionMode ${options.permissionMode}${skips})`;
}

export async function accessList(place: AccessPlace, actor: AccessName): Promise<AccessList> {
  const loaded = await accessAdapters();
  const { configuration, origins } = loaded.wiring.settingsFiles.loadConfiguration({ home: homeOf(place.env), cwd: place.cwd, env: place.env });
  return listedAccess({ ...place, configuration, origins }, actor, loaded);
}

export async function listedAccess(place: LoadedAccess, actor: AccessName, loaded?: AccessAdapters): Promise<AccessList> {
  loaded ??= await accessAdapters();
  const home = homeOf(place.env);
  const adapters = loaded.wiring;
  const { configuration, origins } = place;
  const repository = repositoryPath(place.env);
  const input = { configuration, env: place.env, home, repository };
  const run = runLaunchPolicy(input, adapters);
  const desk = actor === DESK_KEY;
  const placed = { ...run, places: (step: ProfileStep) => stepPlaces(step, notesPlace(input, adapters), TMP_TOKEN, adapters) };
  const policy = desk ? deskPolicy(placed, { adapters, env: place.env, configuration }) : placed;
  const role = desk ? 'actor' : (ROLES[actor] ?? 'actor');
  const mode = desk ? DESK_MODE : configuration.permissions.start;
  const step: ProfileStep = { specId: 'access', owner: actor, noteActor: actor, role, cwd: place.cwd };
  const profile = policy.planner.profile(policy, step);
  const plan = policy.planner.plan(policy, step, { profile, permissionMode: mode });
  if (!('refused' in plan)) await plan.browser?.close();
  const sshKey = await sshKeyEntry(profile.credentials.sshKey, configuration, place.env, home, loaded);
  return {
    actor,
    runner: profile.runner,
    account: profile.account,
    ...(profile.model === undefined ? {} : { model: profile.model }),
    ...(profile.effort === undefined ? {} : { effort: profile.effort }),
    sandbox: profile.sandbox.kind,
    sandboxOrigin: kindOrigin(profile, origins),
    permissionMode: modeText(mode, loaded),
    tools: profile.tools,
    allow: profile.allow,
    ask: profile.ask,
    settingsDeny: settingsDenies(accountClaudeHome(configuration, profile.account, { home, defaultHome: policy.claudeHome }, adapters), policy.places(step)['{worktree}']),
    browserHosts: profile.browser.hosts,
    servers: await servers(profile, role, policy.servers, loaded),
    plugins: profile.plugins,
    skills: profile.skills,
    environment: profile.environment.map(environmentName),
    secrets: profile.credentials.sshKey === undefined ? [] : [profile.credentials.sshKey],
    ...(sshKey === undefined ? {} : { sshKey }),
    ...planned(plan, profile),
    ...webFetchReach(profile),
  };
}
