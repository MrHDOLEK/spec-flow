import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, type McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { parsedArguments } from '../cli-help/argument-parser.ts';
import { browserToolNames, listsEvaluate } from '../actor-browser/browser-server.ts';
import { type ActorContext, actorOperationsFor } from '../actor-operations/actor-scope.ts';
import { type AccountPlaces, claudeAccounts } from '../claude-accounts/claude-accounts.ts';
import { type LaunchPlan, launchPlan, type ProfileStep, stepProfile } from '../actor-profiles/launch-plan.ts';
import { modeOptions } from '../actor-profiles/profile-options.ts';
import type { ActorProfile } from '../flow-contracts/actor-profile.ts';
import { type ActorRole, FLOW_SERVER_NAME } from '../flow-contracts/actor-server.ts';
import { BROWSER_SERVER_NAME } from '../flow-contracts/browser-server.ts';
import type { PermissionMode } from '../flow-contracts/permission-modes.ts';
import { notesPlace, runLaunchPolicy, stepPlaces } from '../mastra/run-launch-policy.ts';
import { repositoryPath } from '../mastra/run-wiring.ts';
import { ACTOR_NAMES, type ActorName, type RunConfiguration } from '../run-configuration/configuration-schema.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { secretSource } from '../secret-source/secret-source.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

type ServerEntry = { name: string; kind: string; tools?: string[] };

type SettingsDeny = { file: string; deny: string[] };

type SshKeyEntry = { name: string; fingerprint: string };

type AccessList = {
  actor: string;
  runner: string;
  account: string;
  model?: string;
  effort?: string;
  sandbox: string;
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

const ROLES: Partial<Record<ActorName, ActorRole>> = { critic: 'critic', close: 'close', postmortem: 'postmortem' };
const IN_PROCESS = 'in process';
const TMP_TOKEN = '{tmp}';
const HOME_PREFIX = '~/';
const PUBLIC_KEY_SUFFIX = '.pub';

function isActorName(name: string): name is ActorName {
  return (ACTOR_NAMES as readonly string[]).includes(name);
}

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

async function sshKeyEntry(name: string | undefined, configuration: RunConfiguration, deps: CliDeps, home: string): Promise<SshKeyEntry | undefined> {
  if (name === undefined) return undefined;
  if (configuration.secrets.source !== 'file') return { name, fingerprint: 'not read: the key lives in 1Password' };
  try {
    const path = await secretSource({ kind: 'file', home, env: deps.env }).secret(name);
    const keyPath = path.startsWith(HOME_PREFIX) ? join(home, path.slice(HOME_PREFIX.length)) : path;
    return { name, fingerprint: fingerprint(readFileSync(`${keyPath}${PUBLIC_KEY_SUFFIX}`, 'utf8')) };
  } catch {
    return { name, fingerprint: `not read: no ${PUBLIC_KEY_SUFFIX} file beside the key` };
  }
}

function flowTools(actor: string, role: ActorRole): string[] {
  const context = { actor, role, step: 'work' } as ActorContext;
  return actorOperationsFor(context).map((operation) => operation.name);
}

function serverKind(config: McpServerConfig | undefined): string {
  const type = (config as { type?: unknown } | undefined)?.type;
  return typeof type === 'string' ? type : 'stdio';
}

async function servers(profile: ActorProfile, role: ActorRole, configured: Readonly<Record<string, McpServerConfig>>): Promise<ServerEntry[]> {
  const entries: ServerEntry[] = [];
  for (const name of profile.mcpServers) {
    if (name === FLOW_SERVER_NAME) entries.push({ name, kind: IN_PROCESS, tools: flowTools(profile.actor, role) });
    else if (name === BROWSER_SERVER_NAME) entries.push({ name, kind: IN_PROCESS, tools: await browserToolNames(listsEvaluate([...profile.tools, ...profile.allow])) });
    else entries.push({ name, kind: serverKind(configured[name]) });
  }
  return entries;
}

function planned(plan: LaunchPlan | { refused: string }, profile: ActorProfile) {
  if ('refused' in plan) {
    const { sandbox } = profile;
    return { deny: profile.deny, write: sandbox.write, read: sandbox.read, denyRead: sandbox.denyRead, denyWrite: sandbox.denyWrite, domains: sandbox.domains, outside: [], refused: plan.refused };
  }
  const { filesystem, network, excludedCommands } = plan.options.sandbox ?? {};
  return {
    deny: [...(plan.options.managedSettings?.permissions?.deny ?? [])],
    write: [...(filesystem?.allowWrite ?? [])],
    read: [...(filesystem?.allowRead ?? [])],
    denyRead: [...(filesystem?.denyRead ?? [])],
    denyWrite: [...(filesystem?.denyWrite ?? [])],
    domains: [...(network?.allowedDomains ?? [])],
    outside: [...(excludedCommands ?? [])],
  };
}

function accountClaudeHome(configuration: RunConfiguration, account: string, places: AccountPlaces): string {
  const chosen = claudeAccounts(configuration.accounts, places)(account);
  return 'home' in chosen ? chosen.home : places.defaultHome;
}

async function accessList(deps: CliDeps, actor: ActorName): Promise<AccessList> {
  const home = deps.env.HOME ?? homedir();
  const { configuration } = loadConfiguration({ home, cwd: deps.cwd, env: deps.env });
  const repository = repositoryPath(deps.env);
  const input = { configuration, env: deps.env, home, repository };
  const policy = { ...runLaunchPolicy(input), places: (step: ProfileStep) => stepPlaces(step, notesPlace(input), TMP_TOKEN) };
  const role = ROLES[actor] ?? 'actor';
  const step: ProfileStep = { specId: 'access', owner: actor, noteActor: actor, role, cwd: deps.cwd };
  const profile = stepProfile(policy, step);
  const flowServer = createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [] });
  const plan = launchPlan(policy, step, { profile, flowServer, permissionMode: configuration.permissions.start });
  if (!('refused' in plan)) await plan.browser?.close();
  const sshKey = await sshKeyEntry(profile.credentials.sshKey, configuration, deps, home);
  return {
    actor,
    runner: profile.runner,
    account: profile.account,
    ...(profile.model === undefined ? {} : { model: profile.model }),
    ...(profile.effort === undefined ? {} : { effort: profile.effort }),
    sandbox: profile.sandbox.kind,
    permissionMode: modeText(configuration.permissions.start),
    tools: profile.tools,
    allow: profile.allow,
    ask: profile.ask,
    settingsDeny: settingsDenies(accountClaudeHome(configuration, profile.account, { home, defaultHome: policy.claudeHome }), policy.places(step)['{worktree}']),
    browserHosts: profile.browser.hosts,
    servers: await servers(profile, role, policy.servers),
    plugins: profile.plugins,
    skills: profile.skills,
    environment: profile.environment.map(environmentName),
    secrets: profile.credentials.sshKey === undefined ? [] : [profile.credentials.sshKey],
    ...(sshKey === undefined ? {} : { sshKey }),
    ...planned(plan, profile),
  };
}

function modeText(mode: PermissionMode): string {
  const options = modeOptions(mode);
  const skips = options.allowDangerouslySkipPermissions ? ' with allowDangerouslySkipPermissions' : '';
  return `${mode} (Claude Code permissionMode ${options.permissionMode}${skips})`;
}

function listText(name: string, values: readonly string[]): string {
  return `${name}: ${values.length > 0 ? values.join(', ') : 'none'}`;
}

function textLines(list: AccessList): string[] {
  return [
    `access: ${list.actor}`,
    `runner: ${list.runner}`,
    `account: ${list.account}`,
    ...(list.model === undefined ? [] : [`model: ${list.model}`]),
    ...(list.effort === undefined ? [] : [`effort: ${list.effort}`]),
    `sandbox: ${list.sandbox}`,
    `permission mode: ${list.permissionMode}`,
    ...(list.refused === undefined ? [] : [`refused at launch: ${list.refused}`]),
    listText('tools', list.tools),
    listText('allow', list.allow),
    listText('ask', list.ask),
    listText('deny', list.deny),
    ...list.settingsDeny.map((entry) => listText(`deny in ${entry.file}`, entry.deny)),
    listText('write', list.write),
    listText('read', list.read),
    listText('denied reads', list.denyRead),
    listText('denied writes', list.denyWrite),
    listText('domains', list.domains),
    listText('outside the sandbox', list.outside),
    listText('browser hosts', list.browserHosts),
    ...list.servers.map((server) => `server: ${server.name} (${server.kind})${server.tools === undefined ? '' : `: ${server.tools.join(', ')}`}`),
    listText('plugins', list.plugins),
    listText('skills', list.skills),
    listText('environment', list.environment),
    listText('secrets', list.secrets),
    ...(list.sshKey === undefined ? [] : [`ssh key: ${list.sshKey.name} ${list.sshKey.fingerprint}`]),
  ];
}

const spec: CliCommandSpec = {
  name: 'access',
  group: 'Inspect',
  summary: 'Show what one actor may read, write, reach and load.',
  description:
    'Lists the runner, the account, the sandbox, the tools, the reads, the writes, the hosts, the servers, the plugins and the skills of one actor. No process starts. It names secrets, never their values.',
  arguments: [{ name: 'actor', description: 'The actor to show.', required: true, choices: ACTOR_NAMES }],
  options: [{ name: 'json', type: 'boolean', description: 'Print the list as JSON.' }],
  examples: [
    { command: 'spec-run access developer', description: 'Show what the developer may read, write and open.' },
    { command: 'spec-run access qa --json', description: 'Print the access of qa as JSON.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    const [actor, ...extra] = parsed.positionals;
    if (actor === undefined || extra.length > 0 || !isActorName(actor)) throw new UsageError(`access takes one of ${ACTOR_NAMES.join(', ')}`);
    const list = await accessList(deps, actor);
    if (parsed.flag('json') === true) deps.print(JSON.stringify(list, null, 2));
    else for (const line of textLines(list)) deps.print(line);
    return EXIT.done;
  },
};
