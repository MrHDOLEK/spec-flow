import type { Environment } from '#lib/child-environment';
import type { Redactor } from '#lib/secret-redaction';
import type { AgentOperation, AgentProfile, ModeName } from '#engine/api';
import { DESK_KEY, type DeskParts, deskSystemPrompt, FLOW_SERVER_NAME, type ProfileStep } from '#processes/spec-flow/api';
import { specFlow } from '#processes/spec-flow/dsl';
import { type DeskMachine, DeskLaunchRun } from './desk-launch-run.ts';
import { launchPlanner, type RunLaunchPolicy } from './launch-planner.ts';
import type { RunPrinters } from './run-printers.ts';
import { type LaunchStep, type TurnRunners, turnRunners } from './turn-runners.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type RunConfiguration = import('#adapters/settings-files').RunConfiguration;
type ClaudeAccounts = import('#adapters/agent-accounts').ClaudeAccounts;
type MastraAgentHost = import('#adapters/model-agent').MastraAgentHost;

type OpenedDesk = Awaited<ReturnType<DeskParts['open']>>;

export type DeskPlace = {
  readonly specId: string;
  readonly operations: readonly AgentOperation[];
  readonly configuration: RunConfiguration;
  readonly policy: RunLaunchPolicy;
  readonly env: Environment;
  readonly cwd: string;
  readonly claudePath: string;
  readonly stateFolder: string;
  readonly accounts: ClaudeAccounts;
  readonly mastraAgent: MastraAgentHost;
  readonly printers: RunPrinters;
  readonly machine: DeskMachine;
  readonly redactor: Redactor;
  readonly adapters: WiringAdapters;
  readonly runners?: TurnRunners | undefined;
};

export const DESK_MODE: ModeName = 'ask';

function deskProfile(configuration: RunConfiguration): AgentProfile {
  const { runner, account, model, effort } = configuration.desk;
  const kind = configuration.sandbox.kind;
  return {
    name: DESK_KEY,
    runner,
    account,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    prompt: { brief: DESK_KEY, references: [] },
    tools: [],
    allow: [],
    deny: [...configuration.rules.deny],
    ask: [...configuration.rules.ask],
    sandbox: { kind, kindFrom: 'machine', machineKind: kind, write: [], read: [], denyRead: [...configuration.rules.denyRead], denyWrite: [], domains: [] },
    browser: { hosts: [] },
    toolServers: [FLOW_SERVER_NAME],
    plugins: [],
    skills: [],
    environment: [...configuration.environment],
    credentials: {},
  };
}

export function deskPolicy(policy: RunLaunchPolicy, place: Pick<DeskPlace, 'adapters' | 'env' | 'configuration'>): RunLaunchPolicy {
  const { adapters, env, configuration } = place;
  const profile = deskProfile(configuration);
  return {
    ...policy,
    profile: () => profile,
    planner: launchPlanner(adapters, env, { definition: specFlow, systemPrompt: () => deskSystemPrompt(configuration.language), browserFolder: () => undefined }),
  };
}

function deskStep(place: DeskPlace): LaunchStep & ProfileStep {
  return { specId: place.specId, owner: DESK_KEY, noteActor: DESK_KEY, role: 'actor', step: DESK_KEY, cwd: place.cwd, prompt: '' };
}

function plannedLaunch(place: DeskPlace, policy: RunLaunchPolicy, profile: AgentProfile): OpenedDesk['launch'] {
  const plan = policy.planner.plan(policy, deskStep(place), { profile, permissionMode: DESK_MODE, definition: specFlow });
  if ('refused' in plan) throw new Error(plan.refused);
  return plan.options.launch;
}

function accountRefusal(place: DeskPlace, profile: AgentProfile): string | undefined {
  const chosen = place.accounts(profile.account);
  return 'refused' in chosen ? chosen.refused : undefined;
}

export function deskParts(place: DeskPlace): DeskParts {
  return {
    open: async (print) => {
      const { configuration, adapters } = place;
      const policy = deskPolicy(place.policy, place);
      const step = deskStep(place);
      const profile = policy.planner.profile(policy, step);
      const refused = accountRefusal(place, profile);
      if (refused !== undefined) throw new Error(refused);
      const launch = plannedLaunch(place, policy, profile);
      const run = new DeskLaunchRun({
        specId: place.specId,
        print,
        logged: (line) => place.printers.logged(place.specId, DESK_KEY, line),
        definition: specFlow,
        mode: DESK_MODE,
        policy,
        env: place.env,
        claudePath: place.claudePath,
        stallMinutes: configuration.desk.stallMinutes,
        taskMinutes: configuration.limits.taskMinutes,
        checkModelInput: configuration.secrets.checkModelInput,
        accounts: place.accounts,
        mastraAgent: place.mastraAgent,
        stateFolder: place.stateFolder,
        redactor: place.redactor,
        machine: place.machine,
        adapters,
      });
      run.serve(place.operations);
      const runners = place.runners ?? turnRunners(adapters);
      const opened: OpenedDesk = {
        runner: runners({ run, step, profile, ended: () => undefined }),
        profile,
        cwd: place.cwd,
        launch,
        stallMinutes: configuration.desk.stallMinutes,
        turnsPerRun: configuration.desk.turnsPerRun,
        release: () => run.release(),
      };
      return opened;
    },
  };
}
