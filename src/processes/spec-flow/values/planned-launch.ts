import type { AgentProfile, LaunchLevel } from '../../../core/process-engine/values/index.ts';
import type { CallJudge } from './call-decisions.ts';
import type { CallFactsReader } from './call-facts.ts';
import type { CommitRules } from './commit-rules.ts';

export type ModeLists<Mode> = { readonly name: string; readonly permissions: readonly Mode[] };

export type PlannedServer = { readonly name: string; readonly source: 'flow' | 'browser' | 'configured' };

export type PlannedSandbox = {
  readonly write: readonly string[];
  readonly denyWrite: readonly string[];
  readonly denyRead: readonly string[];
  readonly read: readonly string[];
  readonly domains: readonly string[];
  readonly outside: readonly string[];
  readonly unixSockets: readonly string[];
};

export type PlannedOptions = {
  readonly launch: LaunchLevel;
  readonly tools: readonly string[];
  readonly denies: readonly string[];
  readonly enabledPlugins: Readonly<Record<string, boolean>>;
  readonly servers: readonly PlannedServer[];
  readonly sandbox: PlannedSandbox;
};

export type UrlTargets = 'ask' | 'refuse';

export type CallPolicy = {
  cwd: string;
  home: string;
  allow: string[];
  deny: string[];
  ask: string[];
  readPlaces: string[];
  secretPaths: string[];
  policyPaths: string[];
  domains: string[];
  browserHosts?: readonly string[];
  commits: CommitRules;
  urlTargets: UrlTargets;
  facts: CallFactsReader;
};

export type PlannedLaunch = {
  readonly profile: AgentProfile;
  readonly options: PlannedOptions;
  readonly additionalDirectories: readonly string[];
  readonly callPolicy: CallPolicy;
  readonly calls: CallJudge;
  readonly sshAgentSocket: string | undefined;
  readonly servesBrowser: boolean;
};
