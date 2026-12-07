import type { Effort, Runner } from './runner-events.ts';
import type { SandboxKind } from './runner-sandbox.ts';

export type ActorPrompt = { brief: string; references: string[] };

export type ActorSandbox = { kind: SandboxKind; write: string[]; read: string[]; denyRead: string[]; denyWrite: string[]; domains: string[] };

export type ActorCredentials = { sshKey?: string; ghLogin?: string };

export type ActorBrowser = { hosts: string[] };

export type ActorProfile = {
  actor: string;
  slice?: string;
  runner: Runner;
  account: string;
  model?: string;
  effort?: Effort;
  prompt: ActorPrompt;
  tools: string[];
  allow: string[];
  deny: string[];
  ask: string[];
  sandbox: ActorSandbox;
  browser: ActorBrowser;
  mcpServers: string[];
  plugins: string[];
  skills: string[];
  environment: string[];
  credentials: ActorCredentials;
};

export const PATH_TOKENS = ['{tmp}', '{worktree}', '{git}', '{repository}', '{notes}'] as const;
export type PathToken = (typeof PATH_TOKENS)[number];
export type PathPlaces = Record<PathToken, string>;
