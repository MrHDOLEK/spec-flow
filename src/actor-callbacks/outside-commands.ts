import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { gitWords } from '../adapters/version-history/index.ts';
import { ghJudgement } from './gh-reach.ts';
import { gitJudgement } from './git-targets.ts';
import { refuse } from './refusal.ts';
import { commandWords } from './read-only-commands.ts';
import { readShell, type Segment, type ShellList, type Word } from '../lib/shell-words/index.ts';

export const OUTSIDE_COMMANDS: readonly string[] = ['git push *', 'git fetch *', 'git ls-remote *', 'gh *'];

export type UrlTargets = 'ask' | 'refuse';

export type OutsidePlaces = { cwd: string; shellCwd: string; home: string; readPlaces: readonly string[]; urlTargets: UrlTargets };

export type OutsideJudgement = { kind: 'refuse'; reason: string } | { kind: 'ask' } | { kind: 'rules' };

export type GitForm = { tool: 'git'; sub: string; args: string[] };
type OutsideForm = GitForm | { tool: 'gh'; args: string[] };

const GIT_HOST_COMMANDS = new Set(['push', 'fetch', 'ls-remote', 'pull']);
const PULL = 'pull';
const WRAPPERS = new Set(['timeout', 'gtimeout', 'nice', 'xargs', 'sudo', 'stdbuf', 'caffeinate', 'command', 'builtin', 'nohup', 'env', 'exec', 'time', 'rtk']);
const FD_DUPLICATES = new Set(['&0', '&1', '&2', '&-']);
const QUOTING = /['"\\$]/;
const GH_TOP_LEVEL_ACTIONS = new Set(['api', 'search', 'browse', 'status']);
const ALONE_AND_PLAIN = 'git push, fetch, ls-remote and gh run outside the sandbox, so the run takes them only alone and plain';
const PULL_REFUSAL = 'git pull writes the work tree outside the sandbox: use git fetch, then git merge';

const RULES: OutsideJudgement = { kind: 'rules' };

function gitForm(args: string[]): GitForm | undefined {
  const { at } = gitWords(args);
  const sub = args[at];
  return sub !== undefined && GIT_HOST_COMMANDS.has(sub) ? { tool: 'git', sub, args: args.slice(at + 1) } : undefined;
}

function formFrom(words: string[]): OutsideForm | undefined {
  const [first, ...args] = words;
  if (first === undefined) return undefined;
  const name = basename(first);
  if (name === 'gh') return { tool: 'gh', args };
  if (name === 'git') return gitForm(args);
  if (!WRAPPERS.has(name)) return undefined;
  const inner = args.findIndex((word) => ['git', 'gh'].includes(basename(word)));
  return inner < 0 ? undefined : formFrom(args.slice(inner));
}

function outsideForm(segment: Segment): OutsideForm | undefined {
  return formFrom(commandWords(segment)?.words ?? segment.words.map((word) => word.text));
}

function pulls(segment: Segment): boolean {
  const form = outsideForm(segment);
  return form?.tool === 'git' && form.sub === PULL;
}

function allSegments(list: ShellList): Segment[] {
  return list.segments.flatMap((segment) => [
    segment,
    ...[...segment.words.flatMap((word) => word.substitutions), ...segment.heredocs.flatMap((heredoc) => heredoc.substitutions)].flatMap(allSegments),
  ]);
}

function nameWords(segment: Segment): Word[] {
  const [first, second, third] = segment.words;
  if (second === undefined) return [];
  if (first?.raw === 'git' || GH_TOP_LEVEL_ACTIONS.has(second.text) || third === undefined || third.text.startsWith('-')) return [second];
  return [second, third];
}

function plainProblem(segment: Segment): string | undefined {
  const first = segment.words[0]?.raw;
  if (first !== 'git' && first !== 'gh') return 'it starts with git or gh itself, with no variable, path or wrapper before it';
  if (first === 'git' && segment.words[1]?.text.startsWith('-')) return 'no git option before the subcommand';
  if (nameWords(segment).some((word) => word.raw !== word.text || QUOTING.test(word.raw))) return 'no quote, backslash or $ in the command or subcommand word';
  if (segment.words.some((word) => word.substitutions.length > 0)) return 'no command substitution';
  if (segment.words.some((word) => word.expands === true)) return 'no variable in a command that runs outside the sandbox';
  if (segment.redirects.some((redirect) => !FD_DUPLICATES.has(redirect.target?.text ?? ''))) return 'no redirect to a file and no here-document';
  return undefined;
}

function real(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return resolve(folder);
  }
}

function workTreeRoot(folder: string): string | undefined {
  for (let at = real(folder); ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (dirname(at) === at) return undefined;
  }
}

export function outsideJudgement(command: string, places: OutsidePlaces): OutsideJudgement {
  const list = readShell(command);
  if (list === undefined) return RULES;
  const bound = allSegments(list).filter((segment) => outsideForm(segment) !== undefined);
  const [lone] = list.segments;
  if (bound.length === 0 || lone === undefined) return RULES;
  if (bound.some(pulls)) return refuse(PULL_REFUSAL);
  const alone = (why: string) => refuse(`${ALONE_AND_PLAIN}: ${why}`);
  if (list.segments.length > 1 || bound.length > 1 || bound[0] !== lone) return alone('one command in the call, with no other part');
  const plain = plainProblem(lone);
  if (plain !== undefined) return alone(plain);
  const workTree = workTreeRoot(places.shellCwd);
  if (workTree !== workTreeRoot(places.cwd)) return alone(`run it from the actor's own work tree, not ${places.shellCwd}`);
  const form = outsideForm(lone);
  if (form === undefined) return RULES;
  return form.tool === 'gh' ? ghJudgement(form.args, places) : gitJudgement(form, places, workTree);
}
