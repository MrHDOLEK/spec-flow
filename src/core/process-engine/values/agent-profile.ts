import type { Effort, Runner } from './runner-events.ts';
import type { MachineSandboxKind, SandboxKind, SandboxKindOrigin } from './runner-sandbox.ts';

export type AgentPrompt = { brief: string; references: string[] };

export type AgentSandbox = { kind: SandboxKind; kindFrom: SandboxKindOrigin; machineKind: MachineSandboxKind; write: string[]; read: string[]; denyRead: string[]; denyWrite: string[]; domains: string[] };

export type AgentCredentials = { sshKey?: string; ghLogin?: string };

export type AgentBrowserHosts = { hosts: string[] };

export type AgentProfile = {
  name: string;
  lane?: string;
  runner: Runner;
  account: string;
  model?: string;
  effort?: Effort;
  prompt: AgentPrompt;
  tools: string[];
  allow: string[];
  deny: string[];
  ask: string[];
  sandbox: AgentSandbox;
  browser: AgentBrowserHosts;
  toolServers: string[];
  plugins: string[];
  skills: string[];
  environment: string[];
  credentials: AgentCredentials;
};

export const PATH_TOKENS = ['{tmp}', '{worktree}', '{git}', '{repository}', '{notes}'] as const;
export type PathToken = (typeof PATH_TOKENS)[number];
export type PathPlaces = Record<PathToken, string>;
