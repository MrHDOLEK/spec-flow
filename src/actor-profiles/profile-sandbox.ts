import { join } from 'node:path';
import type { SandboxSettings } from '@anthropic-ai/claude-agent-sdk';
import { OUTSIDE_COMMANDS } from '../actor-callbacks/outside-commands.ts';
import type { ActorSandbox } from '../core/process-engine/values/index.ts';
import { homeToolReads } from '../actor-callbacks/home-tool-reads.ts';

export type SandboxInput = {
  sandbox: ActorSandbox;
  home: string;
  claudeHome: string;
  secretPaths: readonly string[];
  policyPaths: readonly string[];
  sshAgentSocket?: string | undefined;
};

const CLAUDE_HOME_READS = [['shell-snapshots']];

function unique(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

export function profileSandbox(input: SandboxInput): SandboxSettings {
  const { sandbox } = input;
  const toolReads = [...homeToolReads(input.home), ...CLAUDE_HOME_READS.map((parts) => join(input.claudeHome, ...parts))];
  return {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: false,
    excludedCommands: [...OUTSIDE_COMMANDS],
    filesystem: {
      allowWrite: [...sandbox.write],
      denyWrite: unique([...sandbox.denyWrite, ...input.policyPaths]),
      denyRead: unique([input.home, ...sandbox.denyRead, ...input.secretPaths]),
      allowRead: unique([...sandbox.read, ...toolReads]),
    },
    network: {
      allowedDomains: [...sandbox.domains],
      strictAllowlist: true,
      allowUnixSockets: input.sshAgentSocket ? [input.sshAgentSocket] : [],
    },
  };
}
