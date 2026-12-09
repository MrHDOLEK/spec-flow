import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { type LaunchPolicy, launchPlannerOf } from '../../processes/spec-flow/api/index.ts';
import type { WiringAdapters } from './wiring-adapters.ts';

type BrowserConfig = import('../../adapters/agent-browser/index.ts').BrowserServer['config'];

export type RunLaunchPolicy = LaunchPolicy<BrowserConfig>;

type PlannerAdapters = Pick<WiringAdapters, 'agentBrowser' | 'codingAgent' | 'versionHistory' | 'promptFiles'>;

export function launchPlanner({ agentBrowser, codingAgent, versionHistory, promptFiles }: PlannerAdapters): RunLaunchPolicy['planner'] {
  return launchPlannerOf<BrowserConfig>({
    definition: specFlow,
    uid: () => process.getuid?.(),
    facts: (policy, step, places, plugins) => {
      const git = versionHistory.launchGitFacts(step.cwd, policy.home);
      return {
        ...git,
        repositorySettings: codingAgent.repositorySettingsFacts([git.worktree, places['{repository}']]),
        claudeHome: codingAgent.claudeHomeFacts(policy.claudeHome, plugins),
      };
    },
    systemPrompt: (profile, languages) => promptFiles.actorSystemPrompt(profile, languages).prompt,
    browser: (policy, step, planned) =>
      planned.servesBrowser
        ? agentBrowser.browserServer({
            hosts: planned.profile.browser.hosts,
            profileFolder: agentBrowser.browserProfileFolder(policy.home, step.specId),
            evaluate: agentBrowser.listsEvaluate([...planned.profile.tools, ...planned.profile.allow]),
          })
        : undefined,
  });
}
