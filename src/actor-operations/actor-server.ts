import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { FLOW_SERVER_NAME } from '../processes/spec-flow/values/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { type ActorContext, actorOperationsFor } from './actor-scope.ts';

function redactedArgument(value: unknown, redactor: Redactor): unknown {
  if (typeof value === 'string') return redactor.redact(value);
  if (Array.isArray(value)) return value.map((item) => redactedArgument(item, redactor));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactedArgument(item, redactor)]));
  }
  return value;
}

export function actorServer(context: ActorContext) {
  return createSdkMcpServer({
    name: FLOW_SERVER_NAME,
    version: '0.1.0',
    tools: actorOperationsFor(context).map((operation) =>
      tool(operation.name, operation.description, operation.inputSchema, async (args) => ({
        content: [{ type: 'text' as const, text: await operation.run(context, redactedArgument(args, context.redactor) as Record<string, unknown>) }],
      })),
    ),
  });
}
