import { gitHost } from '../actor-callbacks/git-hosts.ts';
import { parseRule } from '../actor-callbacks/permission-rules.ts';
import type { HomeSettings } from './claude-home.ts';

export type SandboxReach = { domains: readonly string[]; allow: readonly string[]; home: HomeSettings };

const FETCH_DOMAIN = 'domain:';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function texts(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function fetchDomains(rules: readonly string[]): string[] {
  return rules.flatMap((rule) => {
    const { tool, content } = parseRule(rule);
    return tool === 'WebFetch' && content?.startsWith(FETCH_DOMAIN) ? [content.slice(FETCH_DOMAIN.length)] : [];
  });
}

export function sandboxReachRefusal(reach: SandboxReach): string | undefined {
  const profileHost = [...reach.domains, ...fetchDomains(reach.allow)].find(gitHost);
  if (profileHost !== undefined) return `the profile opens the git host ${profileHost} to the sandbox; git and gh reach it only outside the sandbox`;
  const sandbox = record(reach.home.sandbox);
  if (texts(sandbox.excludedCommands).length > 0) return 'the home settings name sandbox.excludedCommands; only the run chooses what leaves the sandbox';
  const homeHost = [...texts(record(sandbox.network).allowedDomains), ...fetchDomains(texts(record(reach.home.permissions).allow))].find(gitHost);
  return homeHost === undefined ? undefined : `the home settings open the git host ${homeHost} to the sandbox; git and gh reach it only outside the sandbox`;
}
