import { ANY_PUBLIC_HOST } from '#engine/values';
import { FETCH_DOMAIN } from './policy-place-names.ts';

export function launchLevelChanged(requested: string, planned: string): string {
  return `the turn asks for the launch level ${requested}, and the plan of its mode gives ${planned}`;
}

export function unconfiguredServer(name: string): string {
  return `the profile names the MCP server ${name}, and the run has no configuration for it`;
}

export function missingPlugins(names: readonly string[], claudeHome: string): string {
  return `the profile names the plugin ${names.join(', ')}, which ${claudeHome} does not hold`;
}

export function missingSkills(names: readonly string[]): string {
  return `the profile names the skill ${names.join(', ')}, which no skills folder and no plugin of the profile holds: run spec-run install`;
}

export function secretReadPlace(place: string, secret: string): string {
  return `the profile reads ${place}, which holds the secret path ${secret}`;
}

export function profileGitHost(host: string): string {
  return `the profile opens the git host ${host} to the sandbox; git and gh reach it only outside the sandbox`;
}

export const HOME_EXCLUDED_COMMANDS = 'the home settings name sandbox.excludedCommands; only the run chooses what leaves the sandbox';

export function homeGitHost(host: string): string {
  return `the home settings open the git host ${host} to the sandbox; git and gh reach it only outside the sandbox`;
}

export type EveryHostEntry = 'profile-allow' | 'home-allow' | 'home-domains';

const EVERY_HOST_FETCH = `WebFetch(${FETCH_DOMAIN}${ANY_PUBLIC_HOST})`;

const EVERY_HOST_PLACES: Readonly<Record<EveryHostEntry, string>> = {
  'profile-allow': `the profile's allow list: ${EVERY_HOST_FETCH}`,
  'home-allow': `the home settings' permissions.allow: ${EVERY_HOST_FETCH}`,
  'home-domains': `the home settings' sandbox.network.allowedDomains: ${ANY_PUBLIC_HOST}`,
};

export function everyHostEntry(entry: EveryHostEntry): string {
  return `${EVERY_HOST_PLACES[entry]} opens the sandbox to every host; to reach the public web with WebFetch only, put ${ANY_PUBLIC_HOST} in the actor's sandbox.domains`;
}

export function wideningSettings(file: string, key: string): string {
  return `${file} ${key}: repository settings may only narrow`;
}

export function localServerWithFileKeys(server: string): string {
  return `the MCP server ${server} runs as a local process, and the key source is file`;
}

export function pluginHooksWithFileKeys(plugin: string): string {
  return `the plugin ${plugin} ships hooks, and the key source is file`;
}
