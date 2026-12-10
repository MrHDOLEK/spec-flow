import { join, relative } from 'node:path';
import { PATH_TOOLS, parseRule } from './permission-rules.ts';
import { type AgentProfile, type AgentSandbox, type PathPlaces, PATH_TOKENS } from '#engine/values';
import { CLAUDE_HOME_SECRET_FILES, CLAUDE_SETTINGS_FILES, CLAUDE_STATE_FILE, GIT_LINK, GIT_PARTS_THAT_RUN_CODE, HOME_CONFIGURATION_ROOT, NESTED_GIT_FOLDERS, POLICY_FILES_IN_A_REPOSITORY } from '../values/index.ts';

export function placed(path: string, places: PathPlaces, home: string): string {
  let text = path;
  for (const token of PATH_TOKENS) text = text.split(token).join(places[token]);
  if (text === '~') return home;
  return text.startsWith('~/') ? join(home, text.slice(2)) : text;
}

function placedRule(rule: string, places: PathPlaces, home: string): string {
  const text = placed(rule, places, home);
  const { tool, content } = parseRule(text);
  if (!PATH_TOOLS.has(tool) || content === undefined || !content.startsWith('/') || content.startsWith('//')) return text;
  return `${tool}(/${content})`;
}

function placedAll(paths: readonly string[], places: PathPlaces, home: string): string[] {
  return [...new Set(paths.map((path) => placed(path, places, home)))];
}

export function placedSandbox(sandbox: AgentSandbox, places: PathPlaces, home: string): AgentSandbox {
  return {
    kind: sandbox.kind,
    kindFrom: sandbox.kindFrom,
    machineKind: sandbox.machineKind,
    write: placedAll(sandbox.write, places, home),
    read: placedAll(sandbox.read, places, home),
    denyRead: placedAll(sandbox.denyRead, places, home),
    denyWrite: placedAll(sandbox.denyWrite, places, home),
    domains: [...sandbox.domains],
  };
}

export function placedProfile(profile: AgentProfile, places: PathPlaces, home: string): AgentProfile {
  return {
    ...profile,
    allow: profile.allow.map((rule) => placedRule(rule, places, home)),
    deny: profile.deny.map((rule) => placedRule(rule, places, home)),
    ask: profile.ask.map((rule) => placedRule(rule, places, home)),
    sandbox: placedSandbox(profile.sandbox, places, home),
  };
}

export function policyPaths(places: PathPlaces, configurationFolder: string, toolFolder: string): string[] {
  const repositories = [...new Set([places['{worktree}'], places['{repository}']])];
  const gitLink = join(places['{worktree}'], GIT_LINK);
  return [
    configurationFolder,
    toolFolder,
    places['{notes}'],
    ...repositories.flatMap((folder) => POLICY_FILES_IN_A_REPOSITORY.map((name) => join(folder, name))),
    ...GIT_PARTS_THAT_RUN_CODE.map((parts) => join(places['{git}'], ...parts)),
    ...(gitLink === places['{git}'] ? [] : [gitLink]),
    join(places['{worktree}'], ...NESTED_GIT_FOLDERS),
  ];
}

export function movedConfigurationPaths(paths: readonly string[], home: string, configurationRoot: string): string[] {
  const homeRoot = join(home, HOME_CONFIGURATION_ROOT);
  if (homeRoot === configurationRoot) return [];
  return paths.flatMap((path) => {
    const inside = relative(homeRoot, path);
    return inside === '' || inside.startsWith('..') || inside.startsWith('/') ? [] : [join(configurationRoot, inside)];
  });
}

export function claudeSecretFiles(claudeHome: string, home: string): string[] {
  return [...[...CLAUDE_SETTINGS_FILES, ...CLAUDE_HOME_SECRET_FILES].map((name) => join(claudeHome, name)), join(home, CLAUDE_STATE_FILE)];
}
