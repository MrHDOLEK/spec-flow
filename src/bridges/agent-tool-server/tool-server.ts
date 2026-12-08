import type { Readable } from 'node:stream';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { AgentOperations } from '../../core/process-engine/api/index.ts';

export function agentToolServer(operations: AgentOperations): McpServer {
  const server = new McpServer({ name: operations.name, version: operations.version }, { instructions: operations.instructions });
  for (const listed of operations.byProcess.values()) {
    for (const operation of listed) {
      server.registerTool(operation.name, { description: operation.description, inputSchema: operation.inputSchema }, async (args) => ({
        content: [{ type: 'text' as const, text: await operation.call(args as Record<string, unknown>) }],
      }));
    }
  }
  return server;
}

export async function serveToolsOverStdio(operations: AgentOperations, input: Readable): Promise<void> {
  const server = agentToolServer(operations);
  const closed = new Promise<void>((resolve) => {
    input.once('end', resolve);
    input.once('close', resolve);
  });
  await server.connect(new StdioServerTransport(input));
  await closed;
  await server.close();
}
