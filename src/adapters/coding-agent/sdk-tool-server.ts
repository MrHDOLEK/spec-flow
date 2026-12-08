import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import type { AgentOperation } from '../../core/process-engine/api/index.ts';

const SDK_SERVER_VERSION = '0.1.0';

export function sdkToolServer(name: string, operations: readonly AgentOperation[]) {
  return createSdkMcpServer({
    name,
    version: SDK_SERVER_VERSION,
    tools: operations.map((operation) =>
      tool(operation.name, operation.description, operation.inputSchema, async (args) => ({
        content: [{ type: 'text' as const, text: await operation.call(args as Record<string, unknown>) }],
      })),
    ),
  });
}
