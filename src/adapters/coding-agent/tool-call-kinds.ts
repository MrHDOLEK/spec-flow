import type { ToolCallKind } from '../../core/process-engine/values/index.ts';

const AGENT_TOOL_PREFIX = 'mcp__';

const KIND_BY_TOOL: Readonly<Record<string, ToolCallKind>> = {
  Bash: 'shell',
  Read: 'read',
  Grep: 'read',
  Glob: 'read',
  Edit: 'write',
  Write: 'write',
  NotebookEdit: 'write',
  MultiEdit: 'write',
  WebFetch: 'fetch',
  WebSearch: 'fetch',
};

export function toolCallKindOf(tool: string): ToolCallKind {
  if (Object.hasOwn(KIND_BY_TOOL, tool)) return KIND_BY_TOOL[tool] as ToolCallKind;
  return tool.startsWith(AGENT_TOOL_PREFIX) ? 'agent-tool' : 'other';
}
