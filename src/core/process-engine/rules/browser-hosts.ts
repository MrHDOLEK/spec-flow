import { ANY_PUBLIC_HOST, type UrlRefusalTexts } from '../values/index.ts';

const WEB_SCHEMES = new Set(['http:', 'https:']);
const SOCKET_SCHEMES = new Set(['ws:', 'wss:']);
const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443', 'ws:': '80', 'wss:': '443' };
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]']);
const LOCAL_SUFFIX = '.localhost';
const EXPLICIT_PORT = /:(\d+)$/;
const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa', '.localdomain', '.home', '.corp', '.intranet', '.private'];
const TRAILING_DOTS = /\.+$/;
const IPV4_ADDRESS = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/;
const FIRST_MULTICAST_OCTET = 224;
const BENCHMARK_SECOND_OCTETS = new Set([18, 19]);
const UNIQUE_LOCAL_IPV6 = ['[fc', '[fd'];
const LINK_LOCAL_IPV6 = ['[fe8', '[fe9', '[fea', '[feb'];
const SITE_LOCAL_IPV6 = ['[fec', '[fed', '[fee', '[fef'];
const MULTICAST_IPV6 = ['[ff'];
const TRANSLATED_IPV6 = ['[64:ff9b:', '[::ffff:', '[::'];
const PRIVATE_IPV6_PREFIXES = [...UNIQUE_LOCAL_IPV6, ...LINK_LOCAL_IPV6, ...SITE_LOCAL_IPV6, ...MULTICAST_IPV6, ...TRANSLATED_IPV6];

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

function privateIpv4(name: string): boolean {
  const octets = IPV4_ADDRESS.exec(name)?.slice(1).map(Number);
  if (octets === undefined) return false;
  const [first = 0, second = 0, third = 0] = octets;
  if (first === 0 || first === 10 || first === 127 || first >= FIRST_MULTICAST_OCTET) return true;
  if (first === 169 && second === 254) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 192 && (second === 168 || (second === 0 && third === 0))) return true;
  if (first === 198 && BENCHMARK_SECOND_OCTETS.has(second)) return true;
  return first === 100 && second >= 64 && second <= 127;
}

function publicName(host: string): boolean {
  const name = host.replace(TRAILING_DOTS, '');
  if (localName(name) || privateIpv4(name)) return false;
  if (name.startsWith('[')) return !PRIVATE_IPV6_PREFIXES.some((prefix) => name.startsWith(prefix));
  if (!name.includes('.')) return false;
  return !PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function anyPublicHost(url: URL, hosts: readonly string[]): boolean {
  return hosts.includes(ANY_PUBLIC_HOST) && url.port === '' && publicName(url.hostname);
}

function refusedPublicName(url: URL, hosts: readonly string[]): boolean {
  return hosts.includes(ANY_PUBLIC_HOST) && url.port === '' && !publicName(url.hostname);
}

function hostListed(url: URL, hosts: readonly string[]): boolean {
  if (anyPublicHost(url, hosts)) return true;
  const port = url.port || DEFAULT_PORTS[url.protocol];
  return hosts.some((entry) => {
    if (entry.trim() === ANY_PUBLIC_HOST) return false;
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

function refusal(address: string, hosts: readonly string[], schemes: ReadonlySet<string>, texts: UrlRefusalTexts): string | undefined {
  const url = parsed(address);
  if (url === undefined) return texts.unreadable(address);
  if (!schemes.has(url.protocol)) return texts.scheme(url.protocol);
  if (hostListed(url, hosts)) return undefined;
  return refusedPublicName(url, hosts) ? texts.notPublic(url.host) : texts.unlisted(url.host);
}

export function browserUrlRefusal(address: string, hosts: readonly string[], texts: UrlRefusalTexts): string | undefined {
  return refusal(address, hosts, WEB_SCHEMES, texts);
}

export function socketUrlRefusal(address: string, hosts: readonly string[], texts: UrlRefusalTexts): string | undefined {
  return refusal(address, hosts, SOCKET_SCHEMES, texts);
}
