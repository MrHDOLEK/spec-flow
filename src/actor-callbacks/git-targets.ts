import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitLines } from '../actor-profiles/git-read.ts';
import { gitHostUrl, urlForm } from './git-hosts.ts';
import type { GitForm, OutsideJudgement, OutsidePlaces } from './outside-commands.ts';
import { refuse } from './refusal.ts';

type LongOption = { word: string; name: string; value: string | undefined };
type GitWords = { longOptions: LongOption[]; shortClusters: string[]; positionals: string[]; values: string[] };

const VALUE_OPTIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  push: new Set(['--push-option', '--repo', '--receive-pack', '--exec', '--recurse-submodules']),
  fetch: new Set([
    '--depth',
    '--deepen',
    '--shallow-since',
    '--shallow-exclude',
    '--jobs',
    '--upload-pack',
    '--submodule-prefix',
    '--recurse-submodules-default',
    '--server-option',
    '--negotiation-tip',
    '--refmap',
    '--filter',
  ]),
  'ls-remote': new Set(['--upload-pack', '--server-option', '--sort', '--exec']),
};
const SHORT_VALUE_OPTIONS: Readonly<Record<string, string>> = { push: 'o', fetch: 'oj', 'ls-remote': 'o' };
const PROGRAM_OPTIONS = ['upload-pack', 'receive-pack', 'exec', 'repo', 'strategy'];
const RECURSE_SUBMODULES = 'recurse-submodules';
const RECURSE_OFF = 'no';
const SIGNED = 'signed';
const MULTIPLE = 'multiple';
const ALL = 'all';
const LS_REMOTE_PROGRAM = 'u';
const END_OF_OPTIONS = '--';
const LOCAL_TRANSPORT = /^(file|ext|fd):/i;
const REMOTE_HELPER = '::';
const PATH_START = /^[/.~]/;
const LFS_CONFIG = '.lfsconfig';
const LFS_COMMANDS = new Set(['push', 'fetch']);
const DEFAULT_REMOTE_KEYS = '^(branch\\..*\\.(remote|pushremote)|remote\\.pushdefault)$';

const RULES: OutsideJudgement = { kind: 'rules' };
const ASK: OutsideJudgement = { kind: 'ask' };

function shortCluster(sub: string, word: string, next: string | undefined, words: GitWords): boolean {
  const letters = word.slice(1);
  const valueLetters = SHORT_VALUE_OPTIONS[sub] ?? '';
  words.shortClusters.push(letters);
  for (let at = 0; at < letters.length; at += 1) {
    if (!valueLetters.includes(letters[at] ?? '')) continue;
    if (at < letters.length - 1) return false;
    if (next !== undefined) words.values.push(next);
    return true;
  }
  return false;
}

function gitWords(form: GitForm): GitWords {
  const words: GitWords = { longOptions: [], shortClusters: [], positionals: [], values: [] };
  const valueOptions = VALUE_OPTIONS[form.sub] ?? new Set<string>();
  let optionsEnded = false;
  for (let at = 0; at < form.args.length; at += 1) {
    const word = form.args[at] ?? '';
    const next = form.args[at + 1];
    if (optionsEnded || !word.startsWith('-') || word === '-') words.positionals.push(word);
    else if (word === END_OF_OPTIONS) optionsEnded = true;
    else if (word.startsWith('--')) {
      const equals = word.indexOf('=');
      const name = equals < 0 ? word.slice(2) : word.slice(2, equals);
      const value = equals < 0 ? undefined : word.slice(equals + 1);
      words.longOptions.push({ word, name, value });
      if (value === undefined && valueOptions.has(`--${name}`)) {
        if (next !== undefined) words.values.push(next);
        at += 1;
      }
    } else if (shortCluster(form.sub, word, next, words)) at += 1;
  }
  return words;
}

function optionProblem(sub: string, words: GitWords): string | undefined {
  for (const { word, name, value } of words.longOptions) {
    if (name === '') continue;
    if (PROGRAM_OPTIONS.some((option) => option.startsWith(name))) return `${word} can name a program or a repository that runs outside the sandbox`;
    if ((RECURSE_SUBMODULES.startsWith(name) || name.startsWith(RECURSE_SUBMODULES)) && value !== RECURSE_OFF) {
      return `${word} runs the hooks of nested repositories outside the sandbox; only =${RECURSE_OFF} is taken`;
    }
    if (sub === 'push' && SIGNED.startsWith(name)) return `${word} signs the push with a program outside the sandbox`;
    if (sub === 'fetch' && MULTIPLE.startsWith(name)) return `${word} names several repositories; fetch one named remote at a time`;
  }
  if (sub === 'ls-remote' && words.shortClusters.some((letters) => letters.includes(LS_REMOTE_PROGRAM))) return '-u names a program to run';
  return undefined;
}

function localShape(word: string): boolean {
  return LOCAL_TRANSPORT.test(word) || word.includes(REMOTE_HELPER) || PATH_START.test(word);
}

function remoteUrls(cwd: string, name: string, sub: string): string[] {
  const fetchUrls = gitLines(cwd, ['remote', 'get-url', '--all', name]);
  return sub === 'push' ? [...fetchUrls, ...gitLines(cwd, ['remote', 'get-url', '--push', '--all', name])] : fetchUrls;
}

function remoteProblem(cwd: string, name: string, sub: string): string | undefined {
  const urls = remoteUrls(cwd, name, sub);
  if (urls.length === 0 || !urls.every(gitHostUrl)) {
    return `the remote ${name} does not point to a git host over https or ssh, so its hooks or helper could run outside the sandbox`;
  }
  return undefined;
}

function defaultTargetProblem(cwd: string, remotes: readonly string[], sub: string): string | undefined {
  if (remotes.length === 0) return 'the repository names no remote';
  for (const remote of remotes) {
    const problem = remoteProblem(cwd, remote, sub);
    if (problem !== undefined) return `with no target git may use any remote, and ${problem}`;
  }
  const defaults = gitLines(cwd, ['config', '--get-regexp', DEFAULT_REMOTE_KEYS]).map((line) => line.slice(line.indexOf(' ') + 1));
  if (defaults.some((value) => !remotes.includes(value))) return 'a branch or push default names a repository that is not a named remote; name the remote';
  return undefined;
}

function targetJudgement(form: GitForm, words: GitWords, places: OutsidePlaces): OutsideJudgement {
  const all = form.sub === 'fetch' && words.longOptions.some(({ name }) => name !== '' && ALL.startsWith(name));
  const [target] = words.positionals;
  const remotes = gitLines(places.shellCwd, ['remote']);
  if (target === undefined || all) {
    if (target !== undefined) return refuse('fetch --all takes no repository');
    const problem = defaultTargetProblem(places.shellCwd, remotes, form.sub);
    return problem === undefined ? RULES : refuse(problem);
  }
  if (remotes.includes(target)) {
    const problem = remoteProblem(places.shellCwd, target, form.sub);
    return problem === undefined ? RULES : refuse(problem);
  }
  if (!urlForm(target)) return refuse(`${target} is not a named remote of the repository`);
  if (!gitHostUrl(target)) return refuse('the target URL does not reach a git host over https or ssh');
  return places.urlTargets === 'refuse' ? refuse('this role reaches only a named remote of the repository, not a URL') : ASK;
}

export function gitJudgement(form: GitForm, places: OutsidePlaces, workTree: string | undefined): OutsideJudgement {
  const words = gitWords(form);
  const option = optionProblem(form.sub, words);
  if (option !== undefined) return refuse(option);
  const local = [...words.positionals, ...words.values].find(localShape);
  if (local !== undefined) return refuse(`${local} is a local repository or a remote helper, whose code would run outside the sandbox`);
  if (LFS_COMMANDS.has(form.sub) && workTree !== undefined && existsSync(join(workTree, LFS_CONFIG))) {
    return refuse(`the work tree holds ${LFS_CONFIG}, which can send git-lfs traffic to another host outside the sandbox`);
  }
  return targetJudgement(form, words, places);
}
