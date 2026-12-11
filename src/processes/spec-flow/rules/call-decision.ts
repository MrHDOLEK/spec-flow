import { basename } from 'node:path';
import { WEB_SCHEMES } from '#engine/values';
import { closedToolFolders } from './home-tool-reads.ts';
import { ACTOR_MARKER_NAME } from '../values/index.ts';
import { browserUrlRefusal, domainListed, hostName, pathInside, publicHostListed, publicWebEntry } from '#engine/rules';
import {
  BROWSER_TOOL_PREFIX,
  BROWSER_URL_REFUSALS,
  type CallDecision,
  type CallJudge,
  type CallPolicy,
  fetchedGitHost,
  FLOW_SERVER_NAME,
  markerChange,
  publicWebScheme,
  RUN_PROGRAM,
  RUN_PROGRAM_CALL,
  SECRET_STORE_CALL,
  unreadableUrl,
} from '../values/index.ts';
import { type CommitOutcome, commitDecision } from './commit-check.ts';
import { gitHost } from './git-hosts.ts';
import { inputPath, placeHolds, placeHoldsReal } from './input-paths.ts';
import { type OutsideJudgement, outsideJudgement } from './outside-commands.ts';
import { bashAllowed, bashParts, ruleMatches, segmentCandidates } from './permission-rules.ts';
import { commandWords, PS_ENVIRONMENT } from './read-only-commands.ts';
import { refuse } from './refusal.ts';
import type { Segment } from '#lib/shell-words';

export const META_TOOLS: readonly string[] = ['ToolSearch'];

const FLOW_TOOL_PREFIX = `mcp__${FLOW_SERVER_NAME}__`;
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);
const WRITE_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit']);
const SECRET_FILE_NAMES = ['configure.env'];
const SSH_CHOICES = /(^|\s)(-o\s*)?(IdentityAgent|IdentitiesOnly|IdentityFile)\b|GIT_SSH_COMMAND|GIT_SSH\b|core\.sshCommand|SSH_AUTH_SOCK=/;
const MARKER_CHANGE = new RegExp(`\\bunset\\s+([A-Za-z_]+\\s+)*${ACTOR_MARKER_NAME}\\b|-u\\s*${ACTOR_MARKER_NAME}\\b|\\b${ACTOR_MARKER_NAME}=`);
const SECRET_STORE_NAME = 'op';
const INTERPRETERS = new Set(['bash', 'sh', 'zsh', 'node', 'npx', 'tsx']);

const PASS: CallDecision = { kind: 'pass' };
const RULE_ASK: CallDecision = { kind: 'ask', source: 'rule' };
const UNLISTED_ASK: CallDecision = { kind: 'ask', source: 'unlisted' };

function homeForms(path: string, home: string): string[] {
  if (!pathInside(path, home) || path === home) return [path];
  const rest = path.slice(home.length + 1);
  return [path, `~/${rest}`, `$HOME/${rest}`, `\${HOME}/${rest}`];
}

const PATH_NAME_CHAR = /[\w.-]/;
const PATH_STEP_UP = /(^|\/)\.\.(\/|$)/;
const PATH_END = /[\s'"`;|&)<>]/;

function mentions(command: string, path: string): boolean {
  for (let at = command.indexOf(path); at !== -1; at = command.indexOf(path, at + 1)) {
    const next = command[at + path.length];
    if (next === undefined || !PATH_NAME_CHAR.test(next)) return true;
  }
  return false;
}

function names(segment: Segment, name: string): boolean {
  const [first, ...args] = commandWords(segment)?.words ?? [];
  if (first === undefined) return false;
  if (basename(first) === name) return true;
  return INTERPRETERS.has(basename(first)) && args.some((arg) => basename(arg) === name);
}

function sshChoice(segment: Segment): boolean {
  const command = commandWords(segment);
  const [first, ...args] = command?.words ?? [];
  if (first !== undefined && ['ssh', 'scp', 'sftp', 'ssh-add'].includes(basename(first)) && args.some((arg) => arg === '-i' || arg.startsWith('-i') || arg === '-F')) return true;
  return segmentCandidates(segment).some((text) => SSH_CHOICES.test(text));
}

function readsEnvironment(segment: Segment): boolean {
  const command = commandWords(segment);
  const [first, ...args] = command?.words ?? [];
  return first !== undefined && basename(first) === 'ps' && args.some((arg) => PS_ENVIRONMENT.test(arg));
}

function pathAfter(command: string, at: number): string {
  const end = command.slice(at).search(PATH_END);
  return end < 0 ? command.slice(at) : command.slice(at, at + end);
}

function closedMention(command: string, form: string, open: readonly string[]): boolean {
  for (let at = command.indexOf(form); at !== -1; at = command.indexOf(form, at + 1)) {
    const rest = pathAfter(command, at + form.length);
    if (rest !== '' && PATH_NAME_CHAR.test(rest[0] ?? '')) continue;
    const part = rest.split('/')[1] ?? '';
    if (!open.includes(part) || PATH_STEP_UP.test(rest)) return true;
  }
  return false;
}

function closedToolRefusal(command: string, home: string): string | undefined {
  for (const { folder, open } of closedToolFolders(home)) {
    const form = homeForms(folder, home).find((candidate) => closedMention(command, candidate, open));
    if (form !== undefined) return `a home folder the sandbox keeps closed: ${form}`;
  }
  return undefined;
}

function textRefusal(command: string, policy: CallPolicy): string | undefined {
  if (MARKER_CHANGE.test(command)) return markerChange(ACTOR_MARKER_NAME);
  const secret = policy.secretPaths.flatMap((path) => homeForms(path, policy.home)).find((form) => mentions(command, form));
  if (secret !== undefined) return `a secret path: ${secret}`;
  const closed = closedToolRefusal(command, policy.home);
  if (closed !== undefined) return closed;
  const named = SECRET_FILE_NAMES.find((name) => command.includes(name));
  return named === undefined ? undefined : `a secret file: ${named}`;
}

type CommitCheck = (segments: Segment[]) => CommitOutcome;

function commitCheckOnce(policy: CallPolicy): CommitCheck {
  let checked: { outcome: CommitOutcome } | undefined;
  return (segments) => {
    checked ??= { outcome: commitDecision(segments, policy.commits, policy.cwd, policy.facts) };
    return checked.outcome;
  };
}

function bashRefusal(command: string, policy: CallPolicy, outside: OutsideJudgement, commitCheck: CommitCheck): string | undefined {
  const text = textRefusal(command, policy);
  if (text !== undefined) return text;
  if (outside.kind === 'refuse') return outside.reason;
  const segments = bashParts(command)?.segments;
  if (segments === undefined) return undefined;
  if (segments.some((segment) => names(segment, RUN_PROGRAM))) return RUN_PROGRAM_CALL;
  if (segments.some((segment) => names(segment, SECRET_STORE_NAME))) return SECRET_STORE_CALL;
  if (segments.some(sshChoice)) return 'an SSH key or agent the profile does not name';
  if (segments.some(readsEnvironment)) return 'ps with the environment of another process';
  const commit = commitCheck(segments);
  return commit?.kind === 'refuse' ? commit.reason : undefined;
}

function bashAsk(command: string, outside: OutsideJudgement, commitCheck: CommitCheck): CallDecision | undefined {
  if (outside.kind === 'ask') return RULE_ASK;
  const parts = bashParts(command);
  if (parts === undefined) return undefined;
  if (commitCheck(parts.segments)?.kind === 'ask') return RULE_ASK;
  return parts.unknown ? UNLISTED_ASK : undefined;
}

const OUTSIDE_RULES: OutsideJudgement = { kind: 'rules' };

function outsideOf(tool: string, input: Record<string, unknown>, policy: CallPolicy, shellCwd: string): OutsideJudgement {
  if (tool !== 'Bash' || typeof input.command !== 'string') return OUTSIDE_RULES;
  return outsideJudgement(input.command, { cwd: policy.cwd, shellCwd, home: policy.home, readPlaces: policy.readPlaces, urlTargets: policy.urlTargets, facts: policy.facts });
}

function pathRefusal(tool: string, input: Record<string, unknown>, policy: CallPolicy): string | undefined {
  const path = inputPath(tool, input, policy);
  if (path === undefined) return undefined;
  const guarded = policy.policyPaths.find((folder) => placeHolds(folder, path, policy.facts));
  if (guarded !== undefined && WRITE_TOOLS.has(tool)) return `a policy path: ${guarded}`;
  const secret = policy.secretPaths.find((folder) => placeHolds(folder, path, policy.facts) || placeHolds(path, folder, policy.facts));
  if (secret !== undefined && (READ_TOOLS.has(tool) || WRITE_TOOLS.has(tool))) return `a secret path: ${secret}`;
  const denyWrite = WRITE_TOOLS.has(tool) ? policy.host?.denyWrites.find((folder) => placeHolds(folder, path, policy.facts)) : undefined;
  if (denyWrite !== undefined) return `a denyWrite path: ${denyWrite}`;
  return undefined;
}

function fetchedUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function hostRefusal(input: Record<string, unknown>, domains: readonly string[]): string | undefined {
  if (typeof input.url !== 'string') return 'a fetch with no URL';
  const url = fetchedUrl(input.url);
  if (url === undefined) return unreadableUrl(input.url);
  const host = hostName(url.hostname);
  if (gitHost(host)) return fetchedGitHost(host);
  const listed = domains.filter((domain) => !publicWebEntry(domain));
  if (domainListed(host, listed)) return undefined;
  if (!publicHostListed(url, domains)) return `a host not listed: ${host}`;
  return WEB_SCHEMES.has(url.protocol) ? undefined : publicWebScheme(url.protocol);
}

function refusal(tool: string, input: Record<string, unknown>, policy: CallPolicy, outside: OutsideJudgement, commitCheck: CommitCheck): string | undefined {
  const places = { cwd: policy.cwd, home: policy.home, facts: policy.facts };
  const denied = policy.deny.find((rule) => ruleMatches(rule, tool, input, places));
  if (denied !== undefined) return `a deny rule: ${denied}`;
  if (tool === 'Bash' && typeof input.command === 'string') return bashRefusal(input.command, policy, outside, commitCheck);
  if (tool === 'WebFetch') return hostRefusal(input, policy.domains);
  if (tool.startsWith(BROWSER_TOOL_PREFIX) && typeof input.url === 'string') return browserUrlRefusal(input.url, policy.browserHosts ?? [], BROWSER_URL_REFUSALS);
  return pathRefusal(tool, input, policy);
}

function writeOutsideHost(tool: string, input: Record<string, unknown>, policy: CallPolicy): boolean {
  if (policy.host === undefined || !WRITE_TOOLS.has(tool)) return false;
  const path = inputPath(tool, input, policy);
  return path !== undefined && !policy.host.writes.some((folder) => placeHoldsReal(folder, path, policy.facts));
}

function readInside(tool: string, input: Record<string, unknown>, policy: CallPolicy): boolean {
  if (!READ_TOOLS.has(tool)) return false;
  const path = inputPath(tool, input, policy);
  return path !== undefined && policy.readPlaces.some((folder) => placeHoldsReal(folder, path, policy.facts));
}

export function decideCall(tool: string, input: Record<string, unknown>, policy: CallPolicy, shellCwd: string = policy.cwd): CallDecision {
  const outside = outsideOf(tool, input, policy, shellCwd);
  const commitCheck = commitCheckOnce(policy);
  const refused = refusal(tool, input, policy, outside, commitCheck);
  if (refused !== undefined) return refuse(refused);
  if (tool.startsWith(FLOW_TOOL_PREFIX) || META_TOOLS.includes(tool)) return PASS;
  if (writeOutsideHost(tool, input, policy)) return RULE_ASK;
  const places = { cwd: policy.cwd, home: policy.home, facts: policy.facts };
  if (policy.ask.some((rule) => ruleMatches(rule, tool, input, places))) return RULE_ASK;
  const asked = tool === 'Bash' && typeof input.command === 'string' ? bashAsk(input.command, outside, commitCheck) : undefined;
  if (asked !== undefined) return asked;
  if (readInside(tool, input, policy)) return PASS;
  if (tool === 'Bash') return typeof input.command === 'string' && bashAllowed(input.command, policy.allow, policy.programFolders) ? PASS : UNLISTED_ASK;
  return policy.allow.some((rule) => ruleMatches(rule, tool, input, places, 'real')) ? PASS : UNLISTED_ASK;
}

export function callJudge(policy: CallPolicy): CallJudge {
  return {
    cwd: policy.cwd,
    home: policy.home,
    decide: (tool, input, shellCwd) => decideCall(tool, input, policy, shellCwd),
    holds: (place, path) => placeHolds(place, path, policy.facts),
    holdsReal: (place, path) => placeHoldsReal(place, path, policy.facts),
  };
}
