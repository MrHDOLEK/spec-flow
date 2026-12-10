import { publicWebEntry } from '#engine/rules';
import { gitHost } from './git-hosts.ts';
import { parseRule } from './permission-rules.ts';
import { everyHostEntry, FETCH_DOMAIN, HOME_EXCLUDED_COMMANDS, homeGitHost, profileGitHost } from '../values/index.ts';

export type SandboxReach = { domains: readonly string[]; allow: readonly string[]; home: Readonly<Record<string, unknown>> };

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

function everyHost(domains: readonly string[]): boolean {
  return domains.some(publicWebEntry);
}

export function sandboxReachRefusal(reach: SandboxReach): string | undefined {
  const profileFetch = fetchDomains(reach.allow);
  const profileHost = [...reach.domains, ...profileFetch].find(gitHost);
  if (profileHost !== undefined) return profileGitHost(profileHost);
  if (everyHost(profileFetch)) return everyHostEntry('profile-allow');
  const sandbox = record(reach.home.sandbox);
  if (texts(sandbox.excludedCommands).length > 0) return HOME_EXCLUDED_COMMANDS;
  const homeDomains = texts(record(sandbox.network).allowedDomains);
  const homeFetch = fetchDomains(texts(record(reach.home.permissions).allow));
  if (everyHost(homeFetch)) return everyHostEntry('home-allow');
  if (everyHost(homeDomains)) return everyHostEntry('home-domains');
  const homeHost = [...homeDomains, ...homeFetch].find(gitHost);
  return homeHost === undefined ? undefined : homeGitHost(homeHost);
}
