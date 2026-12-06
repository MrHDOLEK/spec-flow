import { join } from 'node:path';
import { PATH_TOOLS, parseRule } from '../actor-callbacks/permission-rules.ts';
import type { ActorProfile, ActorSandbox, PathPlaces } from '../flow-contracts/actor-profile.ts';
import { PATH_TOKENS } from '../flow-contracts/actor-profile.ts';

const POLICY_FILES_IN_A_REPOSITORY = ['.claude', '.mcp.json', '.spec-run.yaml'];
const USER_POLICY_FOLDER = ['.config', 'spec-run'];
const GIT_PARTS_THAT_RUN_CODE = [['config'], ['hooks'], ['local-only'], ['modules'], ['worktrees', '*', 'config.worktree'], ['worktrees', '*', 'commondir']];
const NESTED_GIT_FOLDERS = ['**', '.git'];
const CLAUDE_SETTINGS_FILES = ['settings.json', 'settings.local.json'];
const CLAUDE_STATE_FILE = '.claude.json';
const GIT_LINK = '.git';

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

export function placedSandbox(sandbox: ActorSandbox, places: PathPlaces, home: string): ActorSandbox {
  return {
    kind: sandbox.kind,
    write: placedAll(sandbox.write, places, home),
    read: placedAll(sandbox.read, places, home),
    denyRead: placedAll(sandbox.denyRead, places, home),
    denyWrite: placedAll(sandbox.denyWrite, places, home),
    domains: [...sandbox.domains],
  };
}

export function placedProfile(profile: ActorProfile, places: PathPlaces, home: string): ActorProfile {
  return {
    ...profile,
    allow: profile.allow.map((rule) => placedRule(rule, places, home)),
    deny: profile.deny.map((rule) => placedRule(rule, places, home)),
    ask: profile.ask.map((rule) => placedRule(rule, places, home)),
    sandbox: placedSandbox(profile.sandbox, places, home),
  };
}

export function policyPaths(places: PathPlaces, home: string, toolFolder: string): string[] {
  const repositories = [...new Set([places['{worktree}'], places['{repository}']])];
  const gitLink = join(places['{worktree}'], GIT_LINK);
  return [
    join(home, ...USER_POLICY_FOLDER),
    toolFolder,
    places['{notes}'],
    ...repositories.flatMap((folder) => POLICY_FILES_IN_A_REPOSITORY.map((name) => join(folder, name))),
    ...GIT_PARTS_THAT_RUN_CODE.map((parts) => join(places['{git}'], ...parts)),
    ...(gitLink === places['{git}'] ? [] : [gitLink]),
    join(places['{worktree}'], ...NESTED_GIT_FOLDERS),
  ];
}

export function claudeSecretFiles(claudeHome: string, home: string): string[] {
  return [...CLAUDE_SETTINGS_FILES.map((name) => join(claudeHome, name)), join(home, CLAUDE_STATE_FILE)];
}
