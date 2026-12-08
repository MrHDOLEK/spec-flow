import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { DocumentCommand, DocumentCommands, DocumentParams } from '../../core/process-engine/io/index.ts';

export const PLUGIN_URL = 'http://127.0.0.1:27124/mcp';
export const PLUGIN_EXECUTE_TOOL = 'execute';
export const PLUGIN_TIMEOUT_MS = 15000;

export type PluginConnectionOptions = {
  key: () => Promise<string>;
  vaultName?: string;
  url?: string;
  timeoutMs?: number;
};

export type PluginConnection = DocumentCommands & {
  client(): Promise<Client>;
  close(): Promise<void>;
};

export function executeArguments(
  command: DocumentCommand,
  params: DocumentParams,
  vaultName?: string,
): Record<string, unknown> {
  const textParams: Record<string, string> = {};
  const flags: string[] = [];
  for (const [name, value] of Object.entries(params)) {
    if (value === true) flags.push(name);
    else textParams[name] = value;
  }
  return { command, ...(vaultName ? { vault: vaultName } : {}), params: textParams, flags };
}

type TextContent = { type: string; text?: string };

type CliEnvelope = { stdout: string; stderr?: string };

function cliEnvelope(text: string): CliEnvelope | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && typeof (parsed as CliEnvelope).stdout === 'string') {
      return parsed as CliEnvelope;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function cliOutput(text: string): string {
  const envelope = cliEnvelope(text);
  if (!envelope) return text;
  return [envelope.stdout, envelope.stderr ?? ''].filter((part) => part !== '').join('\n');
}

export function answerText(result: unknown): string {
  const content = (result as { content?: TextContent[] }).content ?? [];
  return content
    .filter((item) => item.type === 'text' && typeof item.text === 'string')
    .map((item) => cliOutput(item.text as string))
    .join('\n');
}

export function pluginConnection(options: PluginConnectionOptions): PluginConnection {
  const url = new URL(options.url ?? PLUGIN_URL);
  const timeout = options.timeoutMs ?? PLUGIN_TIMEOUT_MS;
  let connected: Promise<Client> | undefined;

  const connect = async (): Promise<Client> => {
    const key = await options.key();
    const transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    });
    const client = new Client({ name: 'spec-run', version: '0.1.0' });
    await client.connect(transport, { timeout });
    return client;
  };

  const connection: PluginConnection = {
    client() {
      connected ??= connect().catch((error: unknown) => {
        connected = undefined;
        throw error;
      });
      return connected;
    },

    async run(command, params) {
      try {
        const client = await connection.client();
        const result = await client.callTool(
          { name: PLUGIN_EXECUTE_TOOL, arguments: executeArguments(command, params, options.vaultName) },
          undefined,
          { timeout },
        );
        return answerText(result);
      } catch {
        connected = undefined;
        return '';
      }
    },

    async close() {
      const open = connected;
      connected = undefined;
      if (open) await (await open).close();
    },
  };
  return connection;
}
