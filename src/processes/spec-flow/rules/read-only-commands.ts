import { basename, dirname } from 'node:path';
import { sedReadOnly } from './sed-script.ts';
import { GH_READ_GROUPS } from '../values/index.ts';
import { readShell, type Segment, type ShellList, type Word } from '#lib/shell-words';

type ArgsCheck = (args: string[]) => boolean;

const ANY: ArgsCheck = () => true;

const BRANCH_LISTING = /^(-a|-r|-v|-vv|-av|-va|--all|--remotes|--verbose|--show-current|--format=.*|--sort=.*|--no-color|--color=never)$/;
const BRANCH_PATTERN_FLAGS = new Set(['--list', '-l', '--contains', '--merged', '--no-merged', '--points-at']);

const GIT_READS: Record<string, ArgsCheck> = {
  log: ANY,
  show: ANY,
  diff: ANY,
  status: ANY,
  'rev-parse': ANY,
  'ls-files': ANY,
  'ls-tree': ANY,
  'ls-remote': ANY,
  'cat-file': ANY,
  'check-ignore': ANY,
  'merge-base': ANY,
  'show-ref': ANY,
  'symbolic-ref': (args) => args.filter((arg) => !arg.startsWith('-')).length <= 1 && !args.includes('-d') && !args.includes('--delete'),
  describe: ANY,
  blame: ANY,
  shortlog: ANY,
  grep: ANY,
  version: ANY,
  '--version': ANY,
  branch: (args) => args.every((arg) => BRANCH_LISTING.test(arg)) || (args.some((arg) => BRANCH_PATTERN_FLAGS.has(arg)) && args.every((arg) => !arg.startsWith('-') || BRANCH_LISTING.test(arg) || BRANCH_PATTERN_FLAGS.has(arg))),
  tag: (args) => args.length === 0 || args.some((arg) => arg === '-l' || arg === '--list' || arg.startsWith('--contains') || arg.startsWith('--points-at')),
  remote: (args) => args.length === 0 || (args.length === 1 && args[0] === '-v') || args[0] === 'get-url' || (args[0] === 'show' && args.length <= 2),
  config: (args) => args.some((arg) => ['--get', '--get-all', '--list', '-l', '--get-regexp'].includes(arg)),
  worktree: (args) => args[0] === 'list',
  reflog: (args) => args.length === 0 || args[0] === 'show',
  stash: (args) => args[0] === 'list' || args[0] === 'show',
};

const AWK_WRITES = /system\s*\(|getline|print[f]?\s*[^;}]*>\s*["$A-Za-z/]|\|\s*["$A-Za-z]|fflush|close\s*\(|@(include|load)\b/;
const AWK_PROGRAM_FILES = /^(-f|-E|-i|-l|--file|--exec|--include|--load)/;
const GIT_ARGS_THAT_RUN = /^(--output(=|$)|--ext-diff$|--open-files-in-pager|-O)/;
const GIT_SAFE_GLOBALS = /^(--no-pager|-P|--git-dir=.+|--work-tree=.+|--no-optional-locks|--literal-pathspecs)$/;
const XXD_VALUE_FLAGS = new Set(['-c', '-g', '-l', '-s', '-o', '-n', '-cols', '-groupsize', '-len', '-seek', '-offset', '-name']);
const SAFE_ASSIGNMENT = /^(LC_[A-Z]+|LANG|LANGUAGE|TZ|NO_COLOR|CLICOLOR|COLUMNS|LINES|TERM)=/;
const PROGRAM_CHANGING_ASSIGNMENT =
  /^(GIT_\w*|\w*PAGER|LESS\w*|LD_\w+|DYLD_\w+|PATH|HOME|XDG_CONFIG_HOME|XDG_DATA_HOME|BASH_ENV|ENV|ZDOTDIR|PERL5\w*|PERLLIB|PERL_\w+|NODE_OPTIONS|NODE_PATH|PYTHON\w*|RUBY\w*|GEM_\w+|EDITOR|VISUAL|SHELLOPTS|BASHOPTS|PS4|PROMPT_COMMAND|IFS|SSH_\w+|NPM_CONFIG_\w+|npm_config_\w+)=/;
export const SYSTEM_FOLDERS: ReadonlySet<string> = new Set(['/bin', '/usr/bin', '/sbin', '/usr/sbin', '/usr/local/bin']);
const FIND_ACTIONS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls']);
export const PS_ENVIRONMENT = /^-?[A-Za-z]*[eE][A-Za-z]*$/;

function gitRead(args: string[]): boolean {
  let rest = args;
  while (rest[0]?.startsWith('-') && rest[0] !== '--version') {
    if (rest[0] === '-C') rest = rest.slice(2);
    else if (GIT_SAFE_GLOBALS.test(rest[0])) rest = rest.slice(1);
    else return false;
  }
  const [sub, ...subArgs] = rest;
  if (sub === undefined) return false;
  if (subArgs.some((arg) => GIT_ARGS_THAT_RUN.test(arg))) return false;
  return GIT_READS[sub]?.(subArgs) ?? false;
}

function positional(args: string[], valueFlags: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? '';
    if (valueFlags.has(arg)) at += 1;
    else if (!arg.startsWith('-')) found.push(arg);
  }
  return found;
}

export function systemName(name: string, programFolders: readonly string[] = []): string | undefined {
  if (!name.includes('/')) return name;
  const folder = dirname(name);
  return SYSTEM_FOLDERS.has(folder) || programFolders.includes(folder) ? basename(name) : undefined;
}

const COMMANDS: Record<string, ArgsCheck> = {
  ls: ANY,
  cat: ANY,
  head: ANY,
  tail: ANY,
  wc: ANY,
  grep: ANY,
  egrep: ANY,
  fgrep: ANY,
  rg: (args) => !args.some((arg) => arg === '--pre' || arg.startsWith('--pre=')),
  pwd: ANY,
  echo: ANY,
  printf: (args) => !args.includes('-v'),
  date: (args) => !args.some((arg) => arg === '-s' || arg.startsWith('--set')),
  which: ANY,
  type: ANY,
  file: ANY,
  stat: ANY,
  sort: (args) => !args.some((arg) => arg === '-o' || arg.startsWith('--output') || arg.startsWith('--compress-program')),
  uniq: (args) => args.filter((arg) => !arg.startsWith('-')).length <= 1,
  cut: ANY,
  tr: ANY,
  nl: ANY,
  column: ANY,
  fold: ANY,
  seq: ANY,
  basename: ANY,
  dirname: ANY,
  realpath: ANY,
  readlink: ANY,
  test: ANY,
  '[': ANY,
  '[[': ANY,
  true: ANY,
  false: ANY,
  ':': ANY,
  diff: ANY,
  cmp: ANY,
  comm: ANY,
  shasum: ANY,
  md5: ANY,
  sha256sum: ANY,
  jq: ANY,
  id: ANY,
  whoami: ANY,
  uname: ANY,
  hostname: (args) => args.length === 0,
  sleep: ANY,
  exit: ANY,
  return: ANY,
  break: ANY,
  continue: ANY,
  shift: ANY,
  pgrep: ANY,
  cd: ANY,
  tree: (args) => !args.some((arg) => arg.startsWith('-o') || arg === '-R' || arg.startsWith('--output')),
  du: ANY,
  df: ANY,
  less: ANY,
  more: ANY,
  od: ANY,
  hexdump: ANY,
  xxd: (args) => !args.includes('-r') && positional(args, XXD_VALUE_FLAGS).length <= 1,
  git: gitRead,
  gh: (args) =>
    (GH_READ_GROUPS.includes(args[0] ?? '') && ['list', 'view', 'status', 'diff', 'checks'].includes(args[1] ?? '') && `${args[0]} ${args[1]}` !== 'repo list') ||
    (args[0] === 'auth' && args[1] === 'status' && !args.some((arg) => arg === '-t' || arg.startsWith('--show-token'))),
  sed: sedReadOnly,
  awk: (args) => !args.some((arg) => AWK_WRITES.test(arg)) && !args.some((arg) => AWK_PROGRAM_FILES.test(arg)),
  find: (args) => !args.some((arg) => FIND_ACTIONS.has(arg)),
  ps: (args) => !args.some((arg) => PS_ENVIRONMENT.test(arg)),
  bash: (args) => args.length === 1 && args[0] === '--version',
  zsh: (args) => args.length === 1 && args[0] === '--version',
  node: (args) => args.length === 1 && (args[0] === '--version' || args[0] === '-v'),
  npm: (args) => args.length === 1 && (args[0] === '--version' || args[0] === '-v'),
  command: (args) => args[0] === '-v' || args[0] === '-V',
};

const CONTROL_WORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', '{', '}', 'fi', 'done', 'esac']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
export const SAFE_TARGETS = new Set(['/dev/null', '&1', '&2', '&-']);
export const OUTPUT_REDIRECTS = new Set(['>', '>>', '>|', '>&', '<>']);
const ALARM_WRAPPER = /^alarm \d+; exec @ARGV$/;

export type CommandWords = { words: string[]; inner: ShellList[] };

function wordInner(segment: Segment): ShellList[] {
  return [...segment.words.flatMap((word: Word) => word.substitutions), ...segment.heredocs.flatMap((heredoc) => heredoc.substitutions)];
}

export function commandWords(segment: Segment): CommandWords | undefined {
  let words = segment.words.map((word) => word.text);
  for (;;) {
    const first = words[0];
    if (first === undefined) return { words, inner: wordInner(segment) };
    if (CONTROL_WORDS.has(first)) words = words.slice(1);
    else if (ASSIGNMENT.test(first)) words = words.slice(1);
    else if (first === 'for' || first === 'case' || first === 'select') return undefined;
    else if (first === 'rtk') words = words[1] === 'proxy' ? words.slice(2) : words.slice(1);
    else if (first === 'env' && !words.slice(1).some((word) => word.startsWith('-'))) words = words.slice(1);
    else if (first === 'nohup' || first === 'time' || first === 'exec') words = words.slice(1);
    else if (basename(first) === 'time' && words[1] === '-p') words = words.slice(2);
    else if (first === 'perl' && words[1] === '-e' && ALARM_WRAPPER.test(words[2] ?? '')) words = words.slice(3);
    else return { words, inner: wordInner(segment) };
  }
}

export function safeAssignments(segment: Segment, command: CommandWords): boolean {
  return leadingAssignments(segment, command).every((text) => SAFE_ASSIGNMENT.test(text));
}

export function programChangingAssignments(segment: Segment, command: CommandWords): boolean {
  return leadingAssignments(segment, command).some((text) => PROGRAM_CHANGING_ASSIGNMENT.test(text));
}

export function leadingAssignments(segment: Segment, command: CommandWords): string[] {
  return segment.words
    .slice(0, segment.words.length - command.words.length)
    .map((word) => word.text)
    .filter((text) => ASSIGNMENT.test(text));
}

function forListReadOnly(segment: Segment): boolean {
  const [first, , keyword] = segment.words.map((word) => word.text);
  return first === 'for' && (keyword === undefined || keyword === 'in');
}

function segmentReadOnly(segment: Segment, programFolders: readonly string[]): boolean {
  const readOnly = (list: ShellList) => listReadOnly(list, programFolders);
  for (const redirect of segment.redirects) {
    if (OUTPUT_REDIRECTS.has(redirect.op) && !SAFE_TARGETS.has(redirect.target?.text ?? '')) return false;
  }
  if (forListReadOnly(segment)) return segment.words.every((word) => word.substitutions.every(readOnly));
  const command = commandWords(segment);
  if (!command) return false;
  if (!command.inner.every(readOnly)) return false;
  const [name, ...args] = command.words;
  if (name === undefined) return true;
  if (!safeAssignments(segment, command)) return false;
  const rtkName = name === 'read' && segment.words[0]?.text === 'rtk' ? 'cat' : name;
  const known = systemName(rtkName, programFolders);
  return known === undefined ? false : (COMMANDS[known]?.(args) ?? false);
}

export function listReadOnly(list: ShellList, programFolders: readonly string[] = []): boolean {
  return list.segments.every((segment) => segmentReadOnly(segment, programFolders));
}

export function bashReadOnly(command: string, programFolders: readonly string[] = []): boolean {
  const list = readShell(command);
  return list !== undefined && list.segments.length > 0 && listReadOnly(list, programFolders);
}
