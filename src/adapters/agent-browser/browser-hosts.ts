import { BROWSER_SERVER_NAME } from '../../core/process-engine/values/index.ts';

export const BROWSER_TOOL_PREFIX = `mcp__${BROWSER_SERVER_NAME}__`;
const WEB_SCHEMES = new Set(['http:', 'https:']);
const SOCKET_SCHEMES = new Set(['ws:', 'wss:']);
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]']);
const LOCAL_SUFFIX = '.localhost';
const EXPLICIT_PORT = /:(\d+)$/;

type ListedHost = { name: string; port: string | undefined };

function listedHost(entry: string): ListedHost | undefined {
  try {
    const name = new URL(`http://${entry.trim()}`).hostname;
    return { name, port: EXPLICIT_PORT.exec(entry.trim())?.[1] };
  } catch {
    return undefined;
  }
}

function localName(name: string): boolean {
  return LOCAL_NAMES.has(name) || name.endsWith(LOCAL_SUFFIX) || name.startsWith('127.');
}

function hostListed(url: URL, hosts: readonly string[]): boolean {
  const port = url.port || DEFAULT_PORTS[url.protocol];
  return hosts.some((entry) => {
    const listed = listedHost(entry);
    if (listed === undefined || listed.name !== url.hostname) return false;
    if (listed.port !== undefined) return listed.port === port;
    return url.port === '' && !localName(listed.name);
  });
}

function parsed(address: string): URL | undefined {
  try {
    return new URL(address);
  } catch {
    return undefined;
  }
}

function refusal(address: string, hosts: readonly string[], schemes: ReadonlySet<string>): string | undefined {
  const url = parsed(address);
  if (url === undefined) return `a URL the browser cannot read: ${address}`;
  if (!schemes.has(url.protocol)) return `a scheme the browser may not open: ${url.protocol}`;
  return hostListed(url, hosts) ? undefined : `a host and port the profile's browser.hosts does not list: ${url.host}`;
}

export function browserUrlRefusal(address: string, hosts: readonly string[]): string | undefined {
  return refusal(address, hosts, WEB_SCHEMES);
}

export function socketUrlRefusal(address: string, hosts: readonly string[]): string | undefined {
  return refusal(address, hosts, SOCKET_SCHEMES);
}
