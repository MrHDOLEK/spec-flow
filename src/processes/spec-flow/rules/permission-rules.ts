import { basename } from 'node:path';
import { innerScript } from './inner-scripts.ts';
import { type PathReach, pathFormsMatch, type RulePlaces, rulePlace } from './input-paths.ts';
import { commandWords, listReadOnly, OUTPUT_REDIRECTS, programChangingAssignments, SAFE_TARGETS, systemName } from './read-only-commands.ts';
import { readShell, type Segment, type ShellList } from '#lib/shell-words';
import { escapeRegex } from '#lib/regex-literal';
import { domainListed } from '#engine/rules';

export type PermissionRule = { tool: string; content: string | undefined };

const RULE = /^([^()]+)(?:\((.*)\))?$/s;
export const PATH_TOOLS: ReadonlySet<string> = new Set(['Read', 'Edit', 'Write', 'NotebookEdit', 'Grep', 'Glob', 'MultiEdit']);
const INNER_DEPTH = 8;
const SKILL_TOOL = 'Skill';
const SKILL_ARGUMENTS = ' *';

export function skillRule(skill: string): string {
  return `${SKILL_TOOL}(${skill})`;
}

export function parseRule(rule: string): PermissionRule {
  const match = RULE.exec(rule.trim());
  return { tool: match?.[1]?.trim() ?? rule, content: match?.[2] };
}

function wildcard(pattern: string): RegExp {
  const trailingArgs = pattern.endsWith(' *') || pattern.endsWith(':*');
  const body = trailingArgs ? pattern.slice(0, -2) : pattern;
  const source = body.split('*').map(escapeRegex).join('.*');
  return new RegExp(`^${source}${trailingArgs ? '( .*)?' : ''}$`, 's');
}

function skillPattern(pattern: string): RegExp {
  const name = pattern.endsWith(SKILL_ARGUMENTS) ? pattern.slice(0, -SKILL_ARGUMENTS.length) : pattern;
  return new RegExp(`^${name.split('*').map(escapeRegex).join('.*')}$`, 's');
}

function nameMatches(pattern: string, tool: string): boolean {
  if (pattern === tool) return true;
  if (pattern.startsWith('mcp__') && !pattern.includes('*') && tool.startsWith(`${pattern}__`)) return true;
  return pattern.includes('*') && wildcard(pattern).test(tool);
}

function hostOf(input: Record<string, unknown>): string | undefined {
  if (typeof input.url !== 'string') return undefined;
  try {
    return new URL(input.url).hostname;
  } catch {
    return undefined;
  }
}

export type CandidateUse = 'deny' | 'allow';

export function segmentCandidates(segment: Segment, use: CandidateUse = 'deny', programFolders: readonly string[] = []): string[] {
  const command = commandWords(segment);
  const raw = segment.words.map((word) => word.text);
  if (use === 'allow' && command !== undefined && programChangingAssignments(segment, command)) return [raw.join(' ')];
  const stripped = command?.words ?? raw;
  const first = stripped[0] ?? '';
  const name = use === 'deny' ? basename(first) : systemName(first, programFolders);
  const named = stripped.length > 0 && name !== undefined ? [name, ...stripped.slice(1)] : stripped;
  return [...new Set([raw.join(' '), stripped.join(' '), named.join(' ')])].filter((text) => text !== '');
}

export type BashParts = { segments: Segment[]; unknown: boolean };

function listParts(list: ShellList, depth: number): BashParts {
  const parts: BashParts = { segments: [], unknown: false };
  const add = (inner: BashParts) => {
    parts.segments.push(...inner.segments);
    parts.unknown ||= inner.unknown;
  };
  for (const segment of list.segments) {
    parts.segments.push(segment);
    for (const inner of [...segment.words.flatMap((word) => word.substitutions), ...segment.heredocs.flatMap((heredoc) => heredoc.substitutions)]) {
      add(listParts(inner, depth));
    }
    const script = innerScript(segment);
    if (script === undefined) continue;
    const parsed = 'text' in script && depth < INNER_DEPTH ? readShell(script.text) : undefined;
    if (parsed === undefined) parts.unknown = true;
    else add(listParts(parsed, depth + 1));
  }
  return parts;
}

export function bashParts(command: string): BashParts | undefined {
  const list = readShell(command);
  return list === undefined ? undefined : listParts(list, 0);
}

export function bashSegments(command: string): Segment[] | undefined {
  return bashParts(command)?.segments;
}

function bashRuleMatches(content: string, command: string): boolean {
  const pattern = wildcard(content);
  if (pattern.test(command.trim())) return true;
  const segments = bashSegments(command);
  return segments?.some((segment) => segmentCandidates(segment).some((text) => pattern.test(text))) ?? false;
}

export function ruleMatches(rule: string, tool: string, input: Record<string, unknown>, places: RulePlaces, reach: PathReach = 'either'): boolean {
  const parsed = parseRule(rule);
  if (!nameMatches(parsed.tool, tool)) return false;
  if (parsed.content === undefined || parsed.content === '*') return true;
  if (tool === 'Bash') return typeof input.command === 'string' && bashRuleMatches(parsed.content, input.command);
  if (tool === SKILL_TOOL) return typeof input.skill === 'string' && skillPattern(parsed.content).test(input.skill);
  if (tool === 'WebFetch' && parsed.content.startsWith('domain:')) {
    const host = hostOf(input);
    return host !== undefined && domainListed(host, [parsed.content.slice('domain:'.length)]);
  }
  if (PATH_TOOLS.has(tool)) return pathFormsMatch(rulePlace(parsed.content, places), tool, input, places, reach);
  return false;
}

function writingRedirects(segment: Segment): string[] {
  return segment.redirects
    .filter((redirect) => OUTPUT_REDIRECTS.has(redirect.op) && !SAFE_TARGETS.has(redirect.target?.text ?? ''))
    .map((redirect) => `${redirect.op} ${redirect.target?.text ?? ''}`.trim());
}

function segmentAllowed(segment: Segment, rules: readonly string[], programFolders: readonly string[]): boolean {
  if (listReadOnly({ segments: [segment] }, programFolders)) return true;
  const inner = commandWords(segment)?.inner ?? segment.words.flatMap((word) => word.substitutions);
  const redirects = writingRedirects(segment);
  const writes = redirects.length > 0;
  const allowCandidates = segmentCandidates(segment, 'allow', programFolders);
  const candidates = writes ? allowCandidates.map((text) => [text, ...redirects].join(' ')) : allowCandidates;
  const innerAllowed = inner.every((list) => list.segments.every((part) => segmentAllowed(part, rules, programFolders)));
  if (!writes && commandWords(segment)?.words.length === 0) return innerAllowed;
  const ruled = rules.some((rule) => {
    const parsed = parseRule(rule);
    if (parsed.tool !== 'Bash' || parsed.content === undefined) return false;
    if (writes && !parsed.content.includes('>')) return false;
    const pattern = wildcard(parsed.content);
    return candidates.some((text) => pattern.test(text));
  });
  return ruled && innerAllowed;
}

export function bashAllowed(command: string, rules: readonly string[], programFolders: readonly string[] = []): boolean {
  const list = readShell(command);
  if (list === undefined || list.segments.length === 0) return false;
  if (rules.some((rule) => parseRule(rule).tool === 'Bash' && parseRule(rule).content === undefined)) return true;
  return list.segments.every((segment) => segmentAllowed(segment, rules, programFolders));
}
