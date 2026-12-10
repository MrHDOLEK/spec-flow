import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type AgentProfile, ANY_PUBLIC_HOST, BROWSER_SERVER_NAME, type Runner } from '#engine/api';
import { SpawnedGit } from '#lib/git-commands';
import { INSTALL_ROOT } from '#lib/install-root';
import type { Redactor } from '#lib/secret-redaction';
import { programGroups } from '#lib/spawned-programs';
import { NodeTextFiles } from '#lib/text-files';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/api';
import type { ResearchRole, ResearchRunners, ResearchTurnLaunch } from '#processes/research/api';
import { launchPlanner, type PlannedProcess, type RunLaunchPolicy } from './launch-planner.ts';
import { ResearchLaunchRun, type ResearchRunParts } from './research-launch-run.ts';
import { runLaunchPolicy } from './run-launch-policy.ts';
import { type LaunchStep, turnRunners } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';
import { homeOf } from './home-folder.ts';
import { repositoryPath } from './process-wiring.root.ts';

type RunConfiguration = import('#adapters/settings-files').RunConfiguration;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;
type ClaudeAccounts = import('#adapters/agent-accounts').ClaudeAccounts;
type RunnerVerdict = Awaited<ReturnType<ResearchRunners['check']>>;
type VerdictSource = { check(): Promise<RunnerVerdict> };
type RunnerChecks = { readonly codingAgent: () => VerdictSource; readonly modelAgent: () => VerdictSource };

type BrowserStart = () => Promise<string | undefined>;

export type ResearchChoices = {
  readonly tmpRoot?: string | undefined;
  readonly model?: NonNullable<MastraAgentHost['model']> | undefined;
  readonly localSandbox?: NonNullable<MastraAgentHost['localSandbox']> | undefined;
  readonly browser?: BrowserStart | undefined;
};

type ResearchTexts = {
  missingKey(role: ResearchRole, model: string, variables: readonly string[]): string;
  missingModel(role: ResearchRole): string;
  unknownProvider(role: ResearchRole, model: string): string;
  accountRefusal(role: ResearchRole, reason: string): string;
  browserRefusal(role: ResearchRole, reason: string): string;
  providerModel(role: ResearchRole, model: string, runner: Runner): string;
};

type ResearchProcess = {
  readonly definition: PlannedProcess['definition'] & ResearchRunParts['definition'];
  readonly runners: Readonly<Record<ResearchRole, string>>;
  readonly roles: readonly ResearchRole[];
  readonly modelRunner: Runner;
  readonly browsingRole: ResearchRole;
  readonly texts: ResearchTexts;
  systemPrompt(runner: string): string;
};

type ResearchLaunchPlace = {
  readonly key: string;
  readonly env: NodeJS.ProcessEnv;
  readonly redactor: Redactor;
  readonly entry: ResearchRunParts['entry'];
  readonly choices: ResearchChoices;
  readonly research: ResearchProcess;
  readonly adapters: WiringAdapters;
};

type ResearchLaunch = { readonly cwd: string; readonly runners: ResearchRunners; release(): Promise<void> };

const GIT_VARIABLE_PREFIX = 'GIT_';

const PLACE_FOLDER = 'place';
const HISTORY_FOLDER = 'history';
const PLACE_BRANCH = 'research';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null'];
const PRIVATE_FOLDER = 0o700;
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
const WEB_TOOLS = ['WebFetch', 'WebSearch'];
const OK: RunnerVerdict = { kind: 'ok' };
const PROVIDER_SEPARATOR = '/';

const ROLE_SHAPES: Readonly<Record<ResearchRole, Pick<AgentProfile, 'tools' | 'allow' | 'toolServers'>>> = {
  researcher: { tools: [...READ_TOOLS, ...WEB_TOOLS], allow: [...WEB_TOOLS], toolServers: [FLOW_SERVER_NAME] },
  secondModel: { tools: [], allow: [], toolServers: [] },
};

const BROWSING_SHAPE: Pick<AgentProfile, 'toolServers' | 'browser'> = { toolServers: [FLOW_SERVER_NAME, BROWSER_SERVER_NAME], browser: { hosts: [ANY_PUBLIC_HOST] } };

type ResearchProfileNames = Pick<ResearchProcess, 'runners' | 'roles' | 'modelRunner' | 'browsingRole'>;

function researchProfile(configuration: RunConfiguration, role: ResearchRole, research: ResearchProfileNames): AgentProfile {
  const { runner, account, model, effort } = configuration.research[role];
  const name = research.runners[role];
  const browses = role === research.browsingRole && runner === research.modelRunner;
  return {
    name,
    runner,
    account,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...ROLE_SHAPES[role],
    prompt: { brief: name, references: [] },
    deny: [...configuration.rules.deny],
    ask: [...configuration.rules.ask],
    sandbox: { kind: configuration.sandbox.kind, kindFrom: 'machine', machineKind: configuration.sandbox.kind, write: [], read: ['{worktree}', '{tmp}'], denyRead: [...configuration.rules.denyRead], denyWrite: [], domains: [] },
    browser: { hosts: [] },
    plugins: [],
    skills: [],
    environment: [...configuration.environment],
    credentials: {},
    ...(browses ? BROWSING_SHAPE : {}),
  };
}

type RoleProfile = { readonly role: ResearchRole; readonly profile: AgentProfile };

export function researchProfiles(configuration: RunConfiguration, research: ResearchProfileNames): readonly RoleProfile[] {
  return research.roles.map((role) => ({ role, profile: researchProfile(configuration, role, research) }));
}

function researchPolicy(place: ResearchLaunchPlace, configuration: RunConfiguration, tmpRoot: string, roles: readonly RoleProfile[]): RunLaunchPolicy {
  const { env, adapters, research } = place;
  const profiles = new Map(roles.map(({ profile }) => [profile.name, profile]));
  const policy = runLaunchPolicy({ configuration, env, home: homeOf(env), repository: repositoryPath(env), tmpRoot }, adapters);
  return {
    ...policy,
    profile: (choice) => {
      const profile = profiles.get(choice.actor);
      if (profile === undefined) throw new Error(`research has no profile for ${choice.actor}`);
      return profile;
    },
    planner: launchPlanner(adapters, env, { definition: research.definition, systemPrompt: (profile) => research.systemPrompt(profile.name), browserFolder: () => undefined }),
  };
}

function placeEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith(GIT_VARIABLE_PREFIX)));
}

async function madePlace(folder: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const worktree = join(folder, PLACE_FOLDER);
  if (existsSync(worktree)) return undefined;
  mkdirSync(folder, { recursive: true, mode: PRIVATE_FOLDER });
  const git = new SpawnedGit(programGroups(), placeEnvironment(env));
  const history = join(folder, HISTORY_FOLDER);
  const made = await git.run([...QUIET_GIT, 'init', '-q', history]);
  if (made.code !== 0) return made.stderr.trim();
  const added = await git.run([...QUIET_GIT, '-C', history, 'worktree', 'add', '-q', '--orphan', '-b', PLACE_BRANCH, worktree]);
  return added.code === 0 ? undefined : added.stderr.trim();
}

function joinedVerdict(verdicts: readonly RunnerVerdict[]): RunnerVerdict {
  return verdicts.find((verdict) => verdict.kind === 'refused') ?? verdicts.find((verdict) => verdict.kind === 'warning') ?? { kind: 'ok' };
}

function modelKeyVerdict(place: ResearchLaunchPlace, role: ResearchRole, model: string | undefined): RunnerVerdict {
  const { texts } = place.research;
  if (model === undefined) return { kind: 'refused', message: texts.missingModel(role) };
  const variables = place.adapters.modelAgent.providerKeyNames(model);
  if (variables === undefined) return { kind: 'refused', message: texts.unknownProvider(role, model) };
  const given = variables.some((variable) => (place.env[variable] ?? '') !== '');
  return given ? OK : { kind: 'refused', message: texts.missingKey(role, model, variables) };
}

function roleVerdict(place: ResearchLaunchPlace, accounts: ClaudeAccounts, { role, profile }: RoleProfile): RunnerVerdict {
  const chosen = accounts(profile.account);
  const { texts, modelRunner } = place.research;
  if ('refused' in chosen) return { kind: 'refused', message: texts.accountRefusal(role, chosen.refused) };
  if (profile.runner !== modelRunner) return profile.model?.includes(PROVIDER_SEPARATOR) ? { kind: 'refused', message: texts.providerModel(role, profile.model, profile.runner) } : OK;
  if (place.choices.model !== undefined) return OK;
  return modelKeyVerdict(place, role, profile.model);
}

export function askedChecks(runners: readonly Runner[], modelRunner: Runner, checks: RunnerChecks): readonly VerdictSource[] {
  const codingAgent = runners.some((runner) => runner !== modelRunner) ? [checks.codingAgent()] : [];
  const modelAgent = runners.includes(modelRunner) ? [checks.modelAgent()] : [];
  return [...codingAgent, ...modelAgent];
}

async function runnerVerdicts(place: ResearchLaunchPlace, claudePath: string, roles: readonly RoleProfile[]): Promise<RunnerVerdict[]> {
  const { CodingAgentCheck } = place.adapters.codingAgent;
  const { ModelRunnerCheck } = place.adapters.modelAgent;
  const runners = roles.map(({ profile }) => profile.runner);
  const checks = askedChecks(runners, place.research.modelRunner, {
    codingAgent: () => new CodingAgentCheck(claudePath),
    modelAgent: () => new ModelRunnerCheck(new NodeTextFiles(), INSTALL_ROOT),
  });
  return Promise.all(checks.map((check) => check.check()));
}

async function browserVerdict(place: ResearchLaunchPlace, roles: readonly RoleProfile[]): Promise<RunnerVerdict> {
  const browsing = roles.find(({ profile }) => profile.toolServers.includes(BROWSER_SERVER_NAME));
  if (browsing === undefined) return OK;
  const reason = await (place.choices.browser ?? place.adapters.agentBrowser.browserStarts)();
  return reason === undefined ? OK : { kind: 'refused', message: place.research.texts.browserRefusal(browsing.role, reason) };
}

function placeRefusal(folder: string, reason: string): RunnerVerdict {
  return { kind: 'refused', message: `the research place ${folder} was not made: ${reason}` };
}

export function researchLaunch(place: ResearchLaunchPlace): ResearchLaunch {
  const { env, adapters, research, key, entry } = place;
  const home = homeOf(env);
  const { configuration } = adapters.settingsFiles.loadConfiguration({ home, cwd: process.cwd(), env });
  const tmpRoot = place.choices.tmpRoot ?? adapters.scratchFolders.systemTmpRoot();
  const folder = join(tmpRoot, key);
  const cwd = join(folder, PLACE_FOLDER);
  const roles = researchProfiles(configuration, research);
  const policy = researchPolicy(place, configuration, tmpRoot, roles);
  const accounts = adapters.agentAccounts.claudeAccounts(configuration.accounts, { home, defaultHome: policy.claudeHome });
  const run = new ResearchLaunchRun({
    key,
    entry,
    definition: research.definition,
    mode: research.definition.permissions[0]?.name ?? configuration.permissions.start,
    policy,
    env: { ...env },
    claudePath: adapters.settingsFiles.machinePlacesOf(configuration, home).claudeProgram,
    limits: configuration.limits,
    checkModelInput: configuration.secrets.checkModelInput,
    accounts,
    mastraAgent: {
      stateFolder: entry.stateFolder,
      dockerHost: configuration.docker.host,
      ...(place.choices.model === undefined ? {} : { model: place.choices.model }),
      ...(place.choices.localSandbox === undefined ? {} : { localSandbox: place.choices.localSandbox }),
    },
    redactor: place.redactor,
    adapters,
  });
  const runners = turnRunners(adapters);
  const launched = (turn: ResearchTurnLaunch) => {
    run.serve(turn.step, turn.operations);
    const step: LaunchStep = { owner: turn.runner, noteActor: turn.runner, role: 'actor', step: turn.step, cwd, prompt: '' };
    const profile = policy.planner.profile(policy, { ...step, specId: key });
    return { runner: runners({ run, step, profile, ended: () => undefined }), profile };
  };
  return {
    cwd,
    runners: {
      check: async () => {
        const verdict = joinedVerdict([...(await runnerVerdicts(place, run.claudePath, roles)), ...roles.map((role) => roleVerdict(place, accounts, role))]);
        if (verdict.kind === 'refused') return verdict;
        const browser = await browserVerdict(place, roles);
        if (browser.kind === 'refused') return browser;
        const unmade = await madePlace(folder, env);
        return unmade === undefined ? verdict : placeRefusal(folder, unmade);
      },
      launch: launched,
      held: () => run.suspended(),
    },
    release: () => run.release(),
  };
}
