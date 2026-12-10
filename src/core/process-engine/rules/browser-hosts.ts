import { type UrlRefusalTexts, WEB_SCHEMES } from '../values/index.ts';
import { hostName } from './host-names.ts';
import { localName, publicHostListed, publicHostRefused, publicWebEntry } from './public-hosts.ts';

const SOCKET_SCHEMES = new Set(['ws:', 'wss:']);
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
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

function hostListed(url: URL, hosts: readonly string[]): boolean {
  if (publicHostListed(url, hosts)) return true;
  const port = url.port || DEFAULT_PORTS[url.protocol];
  return hosts.some((entry) => {
    if (publicWebEntry(entry)) return false;
    const listed = listedHost(entry);
    if (listed === undefined) return false;
    const name = hostName(listed.name);
    if (name !== hostName(url.hostname)) return false;
    if (listed.port !== undefined) return listed.port === port;
    return url.port === '' && !localName(name);
  });
}

function parsed(address: string): URL | undefined {
  try {
    return new URL(address);
  } catch {
    return undefined;
  }
}

function refusal(address: string, hosts: readonly string[], schemes: ReadonlySet<string>, texts: UrlRefusalTexts): string | undefined {
  const url = parsed(address);
  if (url === undefined) return texts.unreadable(address);
  if (!schemes.has(url.protocol)) return texts.scheme(url.protocol);
  if (hostListed(url, hosts)) return undefined;
  return publicHostRefused(url, hosts) ? texts.notPublic(url.host) : texts.unlisted(url.host);
}

export function browserUrlRefusal(address: string, hosts: readonly string[], texts: UrlRefusalTexts): string | undefined {
  return refusal(address, hosts, WEB_SCHEMES, texts);
}

export function socketUrlRefusal(address: string, hosts: readonly string[], texts: UrlRefusalTexts): string | undefined {
  return refusal(address, hosts, SOCKET_SCHEMES, texts);
}
