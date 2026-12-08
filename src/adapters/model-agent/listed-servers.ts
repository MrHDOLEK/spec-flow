import type { ToolsInput } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import { MCPClient } from '@mastra/mcp';
import type { MastraMCPServerDefinition } from '@mastra/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { AgentToolServer } from '../../core/process-engine/io/index.ts';
import { LISTED_TOOL_PREFIX } from './agent-tool-rules.ts';

export type ListedTools = { tools: ToolsInput; close(): Promise<void> };

type ConnectedServer = { connect(transport: Transport): Promise<void> };

type InProcessServer = AgentToolServer<ConnectedServer>;

type CommandServer = { readonly type?: 'stdio'; readonly command: string; readonly args?: readonly string[]; readonly env?: Readonly<Record<string, string>> };

type Addressed<Kind extends 'http' | 'sse'> = { readonly type: Kind; readonly url: string; readonly headers?: Readonly<Record<string, string>> };

export type ListedServer = InProcessServer | CommandServer | Addressed<'http'> | Addressed<'sse'>;

type ContentPart = { type: string; text?: string };

function toolName(server: string, tool: string): string {
  return `${LISTED_TOOL_PREFIX}${server}__${tool}`;
}

function resultText(result: { content?: unknown; isError?: unknown }): string {
  const parts = Array.isArray(result.content) ? (result.content as ContentPart[]) : [];
  const text = parts.map((part) => (part.type === 'text' ? (part.text ?? '') : `[${part.type}]`)).join('\n');
  return result.isError === true ? `error: ${text}` : text;
}

async function inProcessTools(server: string, config: InProcessServer): Promise<ListedTools> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await config.instance.connect(serverSide);
  const client = new Client({ name: 'spec-run-mastra-agent', version: '0.1.0' });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  const wrapped = Object.fromEntries(
    tools.map((tool) => [
      toolName(server, tool.name),
      createTool({
        id: toolName(server, tool.name),
        description: tool.description ?? tool.name,
        inputSchema: tool.inputSchema,
        execute: async (input: unknown) => resultText((await client.callTool({ name: tool.name, arguments: input as Record<string, unknown> })) as { content?: unknown; isError?: unknown }),
      }),
    ]),
  );
  return { tools: wrapped, close: () => client.close() };
}

function definition(config: ListedServer): MastraMCPServerDefinition | undefined {
  if (config.type === 'sdk') return undefined;
  if (config.type === 'http' || config.type === 'sse') return { url: new URL(config.url), ...(config.headers ? { requestInit: { headers: { ...config.headers } } } : {}) };
  return { command: config.command, args: [...(config.args ?? [])], env: { ...config.env } };
}

async function processTools(servers: Record<string, MastraMCPServerDefinition>): Promise<ListedTools> {
  if (Object.keys(servers).length === 0) return { tools: {}, close: async () => {} };
  const client = new MCPClient({ servers });
  const toolsets = await client.listToolsets();
  const tools = Object.fromEntries(
    Object.entries(toolsets).flatMap(([server, set]) => Object.entries(set as ToolsInput).map(([name, tool]) => [toolName(server, name), tool])),
  );
  return { tools, close: () => client.disconnect() };
}

export async function listedServerTools(listed: Readonly<Record<string, ListedServer>>): Promise<ListedTools> {
  const opened: ListedTools[] = [];
  const processServers: Record<string, MastraMCPServerDefinition> = {};
  try {
    for (const [server, config] of Object.entries(listed)) {
      if (config.type === 'sdk') opened.push(await inProcessTools(server, config));
      const process = definition(config);
      if (process) processServers[server] = process;
    }
    opened.push(await processTools(processServers));
  } catch (error) {
    await Promise.all(opened.map((set) => set.close()));
    throw error;
  }
  return {
    tools: Object.assign({}, ...opened.map((set) => set.tools)) as ToolsInput,
    close: async () => {
      await Promise.all(opened.map((set) => set.close()));
    },
  };
}
