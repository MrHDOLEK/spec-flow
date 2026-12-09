import { errorText } from '../../../lib/error-text/index.ts';
import type { AgentProfile, PathPlaces } from '../../../core/process-engine/values/index.ts';
import type { LanguageSettings, LaunchFacts, PlannedLaunch, ProfileStep } from '../values/index.ts';
import { launchPlan, stepProfile } from '../rules/index.ts';
import type { BrowserHandle, LaunchPlan, LaunchPlanner, LaunchPolicy, PlanRequest } from './launch-planner.port.ts';

export type PlannerParts<Browser> = {
  readonly definition: NonNullable<PlanRequest['definition']>;
  uid(): number | undefined;
  facts(policy: LaunchPolicy<Browser>, step: ProfileStep, places: PathPlaces, plugins: readonly string[]): LaunchFacts;
  systemPrompt(profile: AgentProfile, languages: LanguageSettings): string;
  browser(policy: LaunchPolicy<Browser>, step: ProfileStep, planned: PlannedLaunch): BrowserHandle<Browser> | undefined;
};

function promptText(prompt: () => string): { text: string } | { refused: string } {
  try {
    return { text: prompt() };
  } catch (error) {
    return { refused: errorText(error) };
  }
}

export function launchPlannerOf<Browser>(parts: PlannerParts<Browser>): LaunchPlanner<Browser> {
  const plan = (policy: LaunchPolicy<Browser>, step: ProfileStep, request: PlanRequest): LaunchPlan<Browser> | { refused: string } => {
    const places = policy.places(step);
    const planned = launchPlan(policy, step, {
      ...request,
      places,
      facts: parts.facts(policy, step, places, request.profile.plugins),
      definition: request.definition ?? parts.definition,
      uid: request.uid ?? parts.uid(),
    });
    if ('refused' in planned) return planned;
    const prompt = promptText(() => parts.systemPrompt(planned.profile, policy.languages));
    if ('refused' in prompt) return prompt;
    const browser = parts.browser(policy, step, planned);
    return { ...planned, systemPrompt: prompt.text, ...(browser === undefined ? {} : { browser }) };
  };
  return { profile: stepProfile, plan };
}
