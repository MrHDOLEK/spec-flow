import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { folderVault } from '../notes-folder/folder-vault.fixture.ts';
import type { DocumentCommand, DocumentParams } from '../../core/process-engine/io/index.ts';

export type PluginCall = { command: string; vault?: string; params: Record<string, string>; flags: string[] };

export type PluginStandIn = { url: string; calls: PluginCall[]; server: Server; refuse: number };

export const STAND_IN_KEY = 'stand-in-key-not-a-secret';

export async function startPluginStandIn(root: string): Promise<PluginStandIn> {
  const calls: PluginStandIn['calls'] = [];
  const standIn: PluginStandIn = { url: '', calls, server: createServer(), refuse: 0 };
  const vault = folderVault(root);
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (standIn.refuse > 0 || request.headers.authorization !== `Bearer ${STAND_IN_KEY}`) {
      standIn.refuse = Math.max(0, standIn.refuse - 1);
      response.writeHead(401).end('unauthorized');
      return;
    }
    const server = new McpServer({ name: 'cli-rest-mcp-stand-in', version: '2.2.0' });
    server.registerTool(
      'execute',
      {
        description: 'Run any CLI command by name',
        inputSchema: {
          command: z.string(),
          vault: z.string().optional(),
          params: z.record(z.string(), z.string()).optional(),
          flags: z.array(z.string()).optional(),
        },
      },
      async ({ command, vault: vaultName, params = {}, flags = [] }) => {
        calls.push({ command, ...(vaultName ? { vault: vaultName } : {}), params, flags });
        const cliParams: DocumentParams = { ...params };
        for (const flag of flags) cliParams[flag] = true;
        const stdout = await vault.run(command as DocumentCommand, cliParams);
        const envelope = { ok: true, command, exitCode: 0, stdout, stderr: '', duration: 1 };
        return { content: [{ type: 'text', text: JSON.stringify(envelope) }] };
      },
    );
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response);
  };
  const server = createServer((request, response) => {
    void answer(request, response);
  });
  standIn.server = server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  standIn.url = `http://127.0.0.1:${port}/mcp`;
  return standIn;
}
