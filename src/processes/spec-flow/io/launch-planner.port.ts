import type { AgentProfile, ModeName } from '../../../core/process-engine/values/index.ts';
import type { LanguageSettings } from '../values/index.ts';
import type { PermissionMode } from '../../../core/process-engine/rules/index.ts';
import type { ModeLists, PlannedLaunch, PlanPolicy, ProfilePolicy, ProfileStep } from '../values/index.ts';

export type BrowserHandle<Config = unknown> = { readonly config: Config; readonly profileFolder: string; close(): Promise<void> };

export type LaunchPlan<Browser = unknown> = PlannedLaunch & { readonly systemPrompt: string; readonly browser?: BrowserHandle<Browser> | undefined };

export type PlanRequest = {
  profile: AgentProfile;
  sshAgentSocket?: string | undefined;
  permissionMode?: ModeName | undefined;
  uid?: number | undefined;
  definition?: ModeLists<PermissionMode> | undefined;
};

export type LaunchPlanner<Browser = unknown> = {
  profile(policy: LaunchPolicy<Browser>, step: ProfileStep): AgentProfile;
  plan(policy: LaunchPolicy<Browser>, step: ProfileStep, request: PlanRequest): LaunchPlan<Browser> | { refused: string };
};

export type LaunchPolicy<Browser = unknown> = PlanPolicy &
  ProfilePolicy & {
    removeTmp(specId: string): void;
    permissionMinutes: number;
    languages: LanguageSettings;
    planner: LaunchPlanner<Browser>;
  };
