import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentBrowser } from '@mastra/agent-browser';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema, type CallToolResult, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { AgentToolServer } from '#engine/io';
import { BROWSER_SERVER_NAME } from '#engine/values';
import { errorText } from '#lib/error-text';
import { browserUrlRefusal } from '#engine/rules';
import { BROWSER_TOOL_PREFIX, BROWSER_URL_REFUSALS } from '#processes/spec-flow/values';
import { guardBrowserContext } from './route-guard.ts';

export const EVALUATE_TOOL = 'browser_evaluate';
const PROFILES_FOLDER = ['.local', 'state', 'spec-run', 'browser-profiles'];
const PRIVATE_FOLDER = 0o700;
const SERVER_VERSION = '1.0.0';

export type BrowserServerInput = { hosts: readonly string[]; profileFolder?: string | undefined; evaluate: boolean };

export type BrowserServer = { config: AgentToolServer<McpServer>; profileFolder?: string | undefined; close(): Promise<void> };

type BrowserTool = ReturnType<AgentBrowser['getTools']>[string];
type PageContext = NonNullable<ReturnType<Awaited<ReturnType<AgentBrowser['getManagerForThread']>>['getContext']>>;
type PageResponse = Awaited<ReturnType<Parameters<Parameters<PageContext['route']>[1]>[0]['fetch']>>;

type LoadedBrowser = { tools: Map<string, BrowserTool>; guarded(): Promise<void>; close(): Promise<void> };

export function browserProfilesRoot(home: string): string {
  return join(home, ...PROFILES_FOLDER);
}

export function browserProfileFolder(home: string, specId: string): string {
  return join(browserProfilesRoot(home), `${specId}-${process.pid}-${randomUUID().slice(0, 8)}`);
}

export function listsEvaluate(rules: readonly string[]): boolean {
  return rules.includes(`${BROWSER_TOOL_PREFIX}${EVALUATE_TOOL}`);
}

async function agentBrowser(profileFolder: string | undefined, evaluate: boolean, onLaunch?: () => Promise<void>): Promise<AgentBrowser> {
  const browserModule = await import('@mastra/agent-browser');
  return new browserModule.AgentBrowser({
    headless: true,
    scope: 'shared',
    ...(profileFolder === undefined ? {} : { profile: profileFolder }),
    ...(onLaunch === undefined ? {} : { onLaunch }),
    excludeTools: evaluate ? [] : [EVALUATE_TOOL],
  });
}

export async function browserToolNames(evaluate: boolean): Promise<string[]> {
  return Object.keys((await agentBrowser(undefined, evaluate)).getTools());
}

export async function browserStarts(): Promise<string | undefined> {
  const browser = await agentBrowser(undefined, false);
  try {
    await browser.ensureReady();
    return undefined;
  } catch (error) {
    return errorText(error);
  } finally {
    await browser.close().catch(() => undefined);
  }
}

async function loadedBrowser(input: BrowserServerInput): Promise<LoadedBrowser> {
  const guards = new WeakMap<PageContext, Promise<void>>();
  let launched: AgentBrowser | undefined;
  const guardContext = async () => {
    const context = launched === undefined ? null : (await launched.getManagerForThread()).getContext();
    if (context === null) throw new Error('the browser has no context to guard');
    const guard = guards.get(context) ?? guardBrowserContext<PageResponse>(context, input.hosts);
    guards.set(context, guard);
    await guard;
  };
  const browser = await agentBrowser(input.profileFolder, input.evaluate, guardContext);
  launched = browser;
  const tools = new Map<string, BrowserTool>(Object.values(browser.getTools()).map((tool) => [tool.id, tool]));
  const { profileFolder } = input;
  const guarded = async () => {
    if (profileFolder !== undefined) mkdirSync(profileFolder, { recursive: true, mode: PRIVATE_FOLDER });
    await browser.ensureReady();
    await guardContext();
  };
  return { tools, guarded, close: () => browser.close() };
}

function listed(tool: BrowserTool): Tool {
  const schema = tool.inputSchema instanceof z.ZodType ? z.toJSONSchema(tool.inputSchema) : {};
  return { name: tool.id, description: tool.description ?? tool.id, inputSchema: { type: 'object', ...schema } as Tool['inputSchema'] };
}

function failed(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

async function called(browser: LoadedBrowser, input: BrowserServerInput, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const tool = browser.tools.get(name);
  if (tool?.execute === undefined) return failed(`refused: the browser has no tool ${name}`);
  const refused = typeof args.url === 'string' ? browserUrlRefusal(args.url, input.hosts, BROWSER_URL_REFUSALS) : undefined;
  if (refused !== undefined) return failed(`refused: ${refused}`);
  try {
    await browser.guarded();
    return { content: [{ type: 'text', text: JSON.stringify(await tool.execute(args, {})) }] };
  } catch (error) {
    return failed(errorText(error));
  }
}

export function browserServer(input: BrowserServerInput): BrowserServer {
  let loading: Promise<LoadedBrowser> | undefined;
  const load = () => {
    loading ??= loadedBrowser(input);
    return loading;
  };
  const instance = new McpServer({ name: BROWSER_SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} } });
  instance.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...(await load()).tools.values()].map(listed) }));
  instance.server.setRequestHandler(CallToolRequestSchema, async (request) => called(await load(), input, request.params.name, request.params.arguments ?? {}));
  return {
    config: { type: 'sdk', name: BROWSER_SERVER_NAME, instance },
    profileFolder: input.profileFolder,
    close: async () => {
      try {
        await (await loading?.catch(() => undefined))?.close();
      } finally {
        if (input.profileFolder !== undefined) rmSync(input.profileFolder, { recursive: true, force: true });
      }
    },
  };
}
