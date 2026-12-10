import { join } from 'node:path';
import { publicWebEntry } from '#engine/rules';
import type { AgentSandbox } from '#engine/values';
import { CLAUDE_HOME_READS, type PlannedSandbox } from '../values/index.ts';
import { gitHostDenies } from './git-hosts.ts';
import { homeToolReads } from './home-tool-reads.ts';
import { OUTSIDE_COMMANDS } from './outside-commands.ts';

export type SandboxInput = {
  sandbox: AgentSandbox;
  home: string;
  claudeHome: string;
  secretPaths: readonly string[];
  policyPaths: readonly string[];
  sshAgentSocket?: string | undefined;
};

function unique(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}

export function plannedSandbox(input: SandboxInput): PlannedSandbox {
  const { sandbox } = input;
  const toolReads = [...homeToolReads(input.home), ...CLAUDE_HOME_READS.map((parts) => join(input.claudeHome, ...parts))];
  return {
    kind: sandbox.kind,
    write: [...sandbox.write],
    denyWrite: unique([...sandbox.denyWrite, ...input.policyPaths]),
    denyRead: unique([input.home, ...sandbox.denyRead, ...input.secretPaths]),
    read: unique([...sandbox.read, ...toolReads]),
    domains: sandbox.domains.filter((domain) => !publicWebEntry(domain)),
    deniedDomains: gitHostDenies(),
    outside: [...OUTSIDE_COMMANDS],
    unixSockets: input.sshAgentSocket ? [input.sshAgentSocket] : [],
  };
}
