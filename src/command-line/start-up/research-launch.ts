import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentProfile } from '#engine/api';
import { SpawnedGit } from '#lib/git-commands';
import { INSTALL_ROOT } from '#lib/install-root';
import type { Redactor } from '#lib/secret-redaction';
import { programGroups } from '#lib/spawned-programs';
import { NodeTextFiles } from '#lib/text-files';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/api';
import type { ResearchRunners, ResearchTurnLaunch } from '#processes/research/api';
import { launchPlanner, type PlannedProcess, type RunLaunchPolicy } from './launch-planner.ts';
import { ResearchLaunchRun, type ResearchRunParts } from './research-launch-run.ts';
import { runLaunchPolicy } from './run-launch-policy.ts';
import { type LaunchStep, turnRunners } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';
import { homeOf } from './home-folder.ts';
import { repositoryPath } from './process-wiring.root.ts';

type RunConfiguration = import('#adapters/settings-files').RunConfiguration;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;
type RunnerVerdict = Awaited<ReturnType<ResearchRunners['check']>>;

export type ResearchChoices = { readonly tmpRoot?: string | undefined; readonly model?: NonNullable<MastraAgentHost['model']> | undefined };

type ResearchProcess = {
  readonly definition: PlannedProcess['definition'] & ResearchRunParts['definition'];
  readonly runners: { readonly researcher: string; readonly secondModel: string };
  systemPrompt(runner: string): string;
  missingKey(model: string, variable: string): string;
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

const SECOND_MODEL = 'anthropic/claude-sonnet-5-5';

const SECOND_MODEL_KEY = 'ANTHROPIC_API_KEY';

const GIT_VARIABLE_PREFIX = 'GIT_';

const PLACE_FOLDER = 'place';
const HISTORY_FOLDER = 'history';
const PLACE_BRANCH = 'research';
const QUIET_GIT = ['-c', 'core.hooksPath=/dev/null'];
const PRIVATE_FOLDER = 0o700;
const READ_TOOLS = ['Read', 'Grep', 'Glob'];
const WEB_TOOLS = ['WebFetch', 'WebSearch'];

function researchProfile(configuration: RunConfiguration, name: string, choice: Pick<AgentProfile, 'runner' | 'tools' | 'allow' | 'toolServers'> & { model?: string }): AgentProfile {
  return {
    name,
    ...choice,
    account: 'default',
    prompt: { brief: name, references: [] },
    deny: [...configuration.rules.deny],
    ask: [...configuration.rules.ask],
    sandbox: { kind: 'local', write: [], read: ['{worktree}', '{tmp}'], denyRead: [...configuration.rules.denyRead], denyWrite: [], domains: [] },
    browser: { hosts: [] },
    plugins: [],
    skills: [],
    environment: [...configuration.environment],
    credentials: {},
  };
}

function researchProfiles(configuration: RunConfiguration, runners: ResearchProcess['runners']): ReadonlyMap<string, AgentProfile> {
  return new Map([
    [runners.researcher, researchProfile(configuration, runners.researcher, { runner: 'claude-code', tools: [...READ_TOOLS, ...WEB_TOOLS], allow: [...WEB_TOOLS], toolServers: [FLOW_SERVER_NAME] })],
    [runners.secondModel, researchProfile(configuration, runners.secondModel, { runner: 'mastra-agent', model: SECOND_MODEL, tools: [], allow: [], toolServers: [] })],
  ]);
}

function researchPolicy(place: ResearchLaunchPlace, configuration: RunConfiguration, tmpRoot: string): RunLaunchPolicy {
  const { env, adapters, research } = place;
  const profiles = researchProfiles(configuration, research.runners);
  const policy = runLaunchPolicy({ configuration, env, home: homeOf(env), repository: repositoryPath(env), tmpRoot }, adapters);
  return {
    ...policy,
    profile: (choice) => {
      const profile = profiles.get(choice.actor);
      if (profile === undefined) throw new Error(`research has no profile for ${choice.actor}`);
      return profile;
    },
    planner: launchPlanner(adapters, { definition: research.definition, systemPrompt: (profile) => research.systemPrompt(profile.name) }),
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

function modelKeyVerdict(place: ResearchLaunchPlace): RunnerVerdict {
  const given = place.choices.model !== undefined || (place.env[SECOND_MODEL_KEY] ?? '') !== '';
  return given ? { kind: 'ok' } : { kind: 'refused', message: place.research.missingKey(SECOND_MODEL, SECOND_MODEL_KEY) };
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
  const policy = researchPolicy(place, configuration, tmpRoot);
  const run = new ResearchLaunchRun({
    key,
    entry,
    definition: research.definition,
    mode: research.definition.permissions[0]?.name ?? configuration.permissions.start,
    policy,
    env: { ...env },
    claudePath: env.SPEC_RUN_CLAUDE_PATH ?? adapters.codingAgent.installedCliPath(home),
    limits: configuration.limits,
    checkModelInput: configuration.secrets.checkModelInput,
    accounts: adapters.agentAccounts.claudeAccounts(configuration.accounts, { home, defaultHome: policy.claudeHome }),
    mastraAgent: { stateFolder: entry.stateFolder, dockerHost: configuration.docker.host, ...(place.choices.model === undefined ? {} : { model: place.choices.model }) },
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
        const { CodingAgentCheck } = adapters.codingAgent;
        const { ModelRunnerCheck } = adapters.modelAgent;
        const verdict = joinedVerdict([...(await Promise.all([new CodingAgentCheck(run.claudePath).check(), new ModelRunnerCheck(new NodeTextFiles(), INSTALL_ROOT).check()])), modelKeyVerdict(place)]);
        if (verdict.kind === 'refused') return verdict;
        const unmade = await madePlace(folder, env);
        return unmade === undefined ? verdict : placeRefusal(folder, unmade);
      },
      launch: launched,
      held: () => run.suspended(),
    },
    release: () => run.release(),
  };
}
