import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AgentOperation } from '../../core/process-engine/api/index.ts';
import { sdkToolServer } from './sdk-tool-server.ts';

const ECHO: AgentOperation = {
  name: 'echo',
  description: 'Says the words back.',
  inputSchema: { words: z.string() },
  call: async (args) => `heard: ${String(args.words)}`,
};

describe('sdk tool server', () => {
  it('lists the operations over MCP and answers a call with the text of the operation', async () => {
    const server = sdkToolServer('echoes', [ECHO]);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.instance.connect(serverSide);
    const client = new Client({ name: 'sdk-tool-server-test', version: '0.1.0' });
    await client.connect(clientSide);

    const { tools } = await client.listTools();
    const result = await client.callTool({ name: 'echo', arguments: { words: 'hello' } });
    await client.close();

    expect(tools.map((tool) => tool.name)).toEqual(['echo']);
    expect(result.content).toEqual([{ type: 'text', text: 'heard: hello' }]);
  });
});
