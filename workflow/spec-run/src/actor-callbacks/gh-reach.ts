import { resolve } from 'node:path';
import { gitLines } from '../actor-profiles/git-read.ts';
import { gitHost, hostedRepository } from './git-hosts.ts';
import { expandHome, placeHoldsReal } from './input-paths.ts';
import type { OutsideJudgement, OutsidePlaces } from './outside-commands.ts';
import { refuse } from './refusal.ts';

const RUN_CHANGES = new Set(['alias', 'extension', 'extensions', 'ext']);
const CONFIG_READS = new Set(['get', 'list']);
const AUTH_READ = 'status';
const DISK_WRITES = new Set([
  'repo clone',
  'repo fork',
  'repo sync',
  'repo set-default',
  'release download',
  'run download',
  'pr checkout',
  'gist clone',
  'issue develop',
  'attestation download',
  'codespace cp',
  'codespace ssh',
  'codespace code',
  'codespace jupyter',
]);
const CREATE_WITH_CLONE = 'repo create';
const CLONE_OPTION = /^(-c|--clone)(=|$)/;
const FILE_OUTPUT = /^(-D|-O|--dir(=|$)|--output(=|$))/;
const SHOW_TOKEN = /^--show-token/;
const AUTH_TOKEN_CLUSTER = /^-[A-Za-z]*t[A-Za-z]*$/;
const OTHER_REPOSITORY = /^(-R|--repo(=|$))/;
const API = 'api';
const API_GRAPHQL = 'graphql';
const API_HOST = /^--hostname(=|$)/;
const API_VALUE_FLAGS = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview']);
const API_REPOSITORY_PATH = /^\/?repos\/([^/?#]+)\/([^/?#]+)(?:[/?#]|$)/;
const PLACEHOLDER_REPOSITORY = '{owner}/{repo}';
const NETWORK_URL = /^https?:\/\//i;
const PATH_LIKE = /^(\/|~|\.)/;
const FILE_VALUE = /^[^=]*=@/;
const OPTION_VALUE = /^--[^=]+=/;
const SEARCH = 'search';
const REPOSITORY_GROUP = 'repo';
const REPOSITORY_LIST = 'list';

const RULES: OutsideJudgement = { kind: 'rules' };

function ownRepositories(cwd: string): Set<string> {
  const urls = gitLines(cwd, ['remote']).flatMap((remote) => gitLines(cwd, ['remote', 'get-url', '--all', remote]));
  return new Set(urls.map(hostedRepository).filter((name): name is string => name !== undefined));
}

function urlRepository(word: string): string | undefined {
  try {
    const url = new URL(word);
    return gitHost(url.hostname) ? (hostedRepository(`https://${url.hostname}${url.pathname}`) ?? '') : undefined;
  } catch {
    return '';
  }
}

function ownName(word: string, own: ReadonlySet<string>): boolean {
  if (NETWORK_URL.test(word)) {
    const named = urlRepository(word);
    return named === undefined || own.has(named);
  }
  return word.includes('/') && own.has(word.toLowerCase().replace(/\.git$/, ''));
}

function urlPath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

function apiEndpoint(args: readonly string[]): string | undefined {
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] ?? '';
    if (API_VALUE_FLAGS.has(word)) at += 1;
    else if (!word.startsWith('-')) return word;
  }
  return undefined;
}

function apiProblem(args: readonly string[], own: ReadonlySet<string>): string | undefined {
  if (args.some((word) => API_HOST.test(word))) return 'gh api --hostname reaches another host';
  const endpoint = apiEndpoint(args);
  if (endpoint === undefined || endpoint === API_GRAPHQL) return "gh api reaches only the run's own repository: repos/<owner>/<name>/…";
  const path = NETWORK_URL.test(endpoint) ? urlPath(endpoint) : endpoint;
  const match = API_REPOSITORY_PATH.exec(path);
  const named = match ? `${match[1]}/${match[2]}` : undefined;
  if (named === PLACEHOLDER_REPOSITORY || (named !== undefined && own.has(named.toLowerCase()))) return undefined;
  return "gh api reaches only the run's own repository: repos/<owner>/<name>/…";
}

function readPathOf(word: string): string | undefined {
  if (FILE_VALUE.test(word)) return word.slice(word.indexOf('=@') + 2);
  if (word.startsWith('@')) return word.slice(1);
  if (OPTION_VALUE.test(word)) return word.slice(word.indexOf('=') + 1);
  return word;
}

function outsideReadProblem(args: readonly string[], places: OutsidePlaces, endpoint: string | undefined): string | undefined {
  for (const word of args) {
    if (word === endpoint) continue;
    const path = readPathOf(word);
    if (path === undefined || !PATH_LIKE.test(path)) continue;
    const full = resolve(places.shellCwd, expandHome(path, places.home));
    if (!places.readPlaces.some((place) => placeHoldsReal(place, full))) return `${path} is outside the places the actor reads, and gh would read it outside the sandbox`;
  }
  return undefined;
}

function tokenProblem(sub: string, action: string, args: readonly string[]): string | undefined {
  if (args.some((word) => SHOW_TOKEN.test(word))) return "--show-token prints the owner's token";
  if (sub !== 'auth') return undefined;
  if (action !== AUTH_READ) return `gh auth ${action} reads or changes the owner's token`;
  return args.some((word) => AUTH_TOKEN_CLUSTER.test(word)) ? "gh auth status -t prints the owner's token" : undefined;
}

function diskProblem(pair: string, args: readonly string[]): string | undefined {
  if (DISK_WRITES.has(pair) || (pair === CREATE_WITH_CLONE && args.some((word) => CLONE_OPTION.test(word)))) return `gh ${pair} writes to disk outside the sandbox`;
  const output = args.find((word) => FILE_OUTPUT.test(word));
  return output === undefined ? undefined : `${output} writes a file outside the sandbox`;
}

function reachProblem(sub: string, action: string, args: readonly string[], own: ReadonlySet<string>): string | undefined {
  const other = args.find((word) => OTHER_REPOSITORY.test(word));
  if (other !== undefined) return `${other} names another repository; gh works on the run's own repository`;
  if (sub === SEARCH) return 'gh search reads other repositories';
  if (sub === REPOSITORY_GROUP && action === REPOSITORY_LIST) return 'gh repo list reads other repositories';
  if (sub === API) return apiProblem(args.slice(1), own);
  const target = sub === REPOSITORY_GROUP ? args.slice(2).find((word) => !word.startsWith('-')) : undefined;
  if (target !== undefined && !ownName(target, own)) return `${target} is not the run's own repository`;
  const foreign = args.find((word) => NETWORK_URL.test(word) && !ownName(word, own));
  return foreign === undefined ? undefined : `${foreign} is not in the run's own repository`;
}

export function ghJudgement(args: readonly string[], places: OutsidePlaces): OutsideJudgement {
  const [sub = '', action = ''] = args;
  if (RUN_CHANGES.has(sub) || (sub === 'config' && !CONFIG_READS.has(action))) return refuse(`gh ${sub} changes what gh runs`);
  const problem =
    tokenProblem(sub, action, args) ??
    diskProblem(`${sub} ${action}`, args) ??
    reachProblem(sub, action, args, ownRepositories(places.shellCwd)) ??
    outsideReadProblem(args, places, sub === API ? apiEndpoint(args.slice(1)) : undefined);
  return problem === undefined ? RULES : refuse(problem);
}
