export function launchLevelChanged(requested: string, planned: string): string {
  return `the turn asks for the launch level ${requested}, and the plan of its mode gives ${planned}`;
}

export function unconfiguredServer(name: string): string {
  return `the profile names the MCP server ${name}, and the run has no configuration for it`;
}

export function missingPlugins(names: readonly string[], claudeHome: string): string {
  return `the profile names the plugin ${names.join(', ')}, which ${claudeHome} does not hold`;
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

export function wideningSettings(file: string, key: string): string {
  return `${file} ${key}: repository settings may only narrow`;
}

export function localServerWithFileKeys(server: string): string {
  return `the MCP server ${server} runs as a local process, and the key source is file`;
}

export function pluginHooksWithFileKeys(plugin: string): string {
  return `the plugin ${plugin} ships hooks, and the key source is file`;
}
