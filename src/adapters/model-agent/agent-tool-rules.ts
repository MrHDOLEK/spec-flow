import { resolve } from 'node:path';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { expandHome } from '../../core/process-engine/rules/index.ts';
import type { ToolCallKind } from '../../core/process-engine/values/index.ts';

export type RuleForm = { tool: string; input: Record<string, unknown>; shellCwd?: string; written?: string };

export type RulePlaces = { worktree: string; home: string };

const { FILESYSTEM, SANDBOX } = WORKSPACE_TOOLS;

const READ_FORMS: ReadonlyMap<string, string> = new Map([
  [FILESYSTEM.READ_FILE, 'Read'],
  [FILESYSTEM.FILE_STAT, 'Read'],
  [FILESYSTEM.LIST_FILES, 'Glob'],
  [FILESYSTEM.GREP, 'Grep'],
]);

const WRITE_FORMS: ReadonlyMap<string, string> = new Map([
  [FILESYSTEM.WRITE_FILE, 'Write'],
  [FILESYSTEM.EDIT_FILE, 'Edit'],
  [FILESYSTEM.DELETE, 'Write'],
  [FILESYSTEM.MKDIR, 'Write'],
]);

const CALL_KINDS: ReadonlyMap<string, ToolCallKind> = new Map([
  ['Read', 'read'],
  ['Glob', 'read'],
  ['Grep', 'read'],
  ['Write', 'write'],
  ['Edit', 'write'],
  ['Bash', 'shell'],
]);

export const LISTED_TOOL_PREFIX = 'mcp__';
export const RUN_SIDE_COMMANDS: ReadonlyMap<string, string> = new Map([
  ['git_add', 'git add'],
  ['git_commit', 'git commit'],
  ['git_push', 'git push'],
  ['git_fetch', 'git fetch'],
  ['gh', 'gh'],
]);

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function placed(path: string, places: RulePlaces): string {
  return resolve(places.worktree, expandHome(path, places.home));
}

function quoted(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;
}

export function runSideCommand(name: string, args: readonly string[]): string | undefined {
  const command = RUN_SIDE_COMMANDS.get(name);
  return command === undefined ? undefined : [command, ...args.map(quoted)].join(' ');
}

export function ruleForm(toolName: string, args: Record<string, unknown>, places: RulePlaces): RuleForm | undefined {
  if (toolName.startsWith(LISTED_TOOL_PREFIX)) return { tool: toolName, input: args };
  if (toolName === SANDBOX.EXECUTE_COMMAND) {
    const command = text(args.command);
    if (command === undefined) return undefined;
    const cwd = text(args.cwd);
    return { tool: 'Bash', input: { command }, shellCwd: cwd === undefined ? places.worktree : placed(cwd, places) };
  }
  const runSide = runSideCommand(toolName, Array.isArray(args.args) ? args.args.map(String) : []);
  if (runSide !== undefined) return { tool: 'Bash', input: { command: runSide } };
  const path = text(args.path) ?? '.';
  const read = READ_FORMS.get(toolName);
  if (read === 'Grep') return { tool: read, input: { pattern: String(args.pattern ?? ''), path: placed(path, places) } };
  if (read !== undefined) return { tool: read, input: { file_path: placed(path, places) } };
  const write = WRITE_FORMS.get(toolName);
  if (write !== undefined) return { tool: write, input: { file_path: placed(path, places) }, written: placed(path, places) };
  return undefined;
}

export function toolCallKind(tool: string): ToolCallKind {
  if (tool.startsWith(LISTED_TOOL_PREFIX)) return 'agent-tool';
  return CALL_KINDS.get(tool) ?? 'other';
}
