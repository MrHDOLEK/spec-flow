import type { Environment } from '#lib/child-environment';
import { specFlow } from '#processes/spec-flow/dsl';
import { type LaunchPolicy, launchPlannerOf } from '#processes/spec-flow/api';
import type { WiringAdapters } from './wiring-adapters.ts';
import { runStateOf } from './run-state.ts';

type BrowserConfig = import('#adapters/agent-browser').BrowserServer['config'];

export type RunLaunchPolicy = LaunchPolicy<BrowserConfig>;

export type PlannedProcess = Pick<Parameters<typeof launchPlannerOf<BrowserConfig>>[0], 'definition' | 'systemPrompt'> & {
  browserFolder(stateFolder: string, specId: string): string | undefined;
};

type PlannerAdapters = Pick<WiringAdapters, 'agentBrowser' | 'codingAgent' | 'versionHistory' | 'promptFiles'>;

function specFlowPlanning({ promptFiles, agentBrowser }: Pick<WiringAdapters, 'promptFiles' | 'agentBrowser'>): PlannedProcess {
  return {
    definition: specFlow,
    systemPrompt: (profile, languages) => promptFiles.actorSystemPrompt(profile, languages).prompt,
    browserFolder: agentBrowser.browserProfileFolder,
  };
}

export function launchPlanner(adapters: PlannerAdapters, env: Environment, planning: PlannedProcess = specFlowPlanning(adapters)): RunLaunchPolicy['planner'] {
  const { agentBrowser, codingAgent, versionHistory } = adapters;
  return launchPlannerOf<BrowserConfig>({
    definition: planning.definition,
    machine: () => ({ uid: process.getuid?.(), sudoUser: env.SUDO_USER || undefined }),
    facts: (policy, step, places, plugins) => {
      const git = versionHistory.launchGitFacts(step.cwd, policy.home);
      return {
        ...git,
        repositorySettings: codingAgent.repositorySettingsFacts([git.worktree, places['{repository}']]),
        claudeHome: codingAgent.claudeHomeFacts(policy.claudeHome, plugins),
        heldSkills: codingAgent.heldSkills(policy.skillsFolder, policy.claudeHome),
      };
    },
    systemPrompt: (profile, languages) => planning.systemPrompt(profile, languages),
    browser: (policy, step, planned) =>
      planned.servesBrowser
        ? agentBrowser.browserServer({
            hosts: planned.profile.browser.hosts,
            profileFolder: planning.browserFolder(runStateOf(env, policy.home).folder, step.specId),
            evaluate: agentBrowser.listsEvaluate([...planned.profile.tools, ...planned.profile.allow]),
          })
        : undefined,
  });
}
