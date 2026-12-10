import { ANY_PUBLIC_HOST } from '../values/index.ts';
import { hostName } from './host-names.ts';

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]']);
const LOCAL_SUFFIX = '.localhost';
const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa', '.localdomain', '.home', '.corp', '.intranet', '.private'];
const DOTTED_HOST_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/;
const IPV4_ADDRESS = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/;
const FIRST_MULTICAST_OCTET = 224;
const BENCHMARK_SECOND_OCTETS = new Set([18, 19]);
const UNIQUE_LOCAL_IPV6 = ['[fc', '[fd'];
const LINK_LOCAL_IPV6 = ['[fe8', '[fe9', '[fea', '[feb'];
const SITE_LOCAL_IPV6 = ['[fec', '[fed', '[fee', '[fef'];
const MULTICAST_IPV6 = ['[ff'];
const TRANSLATED_IPV6 = ['[64:ff9b:', '[::ffff:', '[::', '[2002:'];
const PRIVATE_IPV6_PREFIXES = [...UNIQUE_LOCAL_IPV6, ...LINK_LOCAL_IPV6, ...SITE_LOCAL_IPV6, ...MULTICAST_IPV6, ...TRANSLATED_IPV6];

export function localName(name: string): boolean {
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
  const name = hostName(host);
  if (localName(name) || privateIpv4(name)) return false;
  if (name.startsWith('[')) return !PRIVATE_IPV6_PREFIXES.some((prefix) => name.startsWith(prefix));
  if (!DOTTED_HOST_NAME.test(name)) return false;
  return !PRIVATE_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

export function publicWebEntry(entry: string): boolean {
  return entry.trim() === ANY_PUBLIC_HOST;
}

function publicWebListed(hosts: readonly string[]): boolean {
  return hosts.some(publicWebEntry);
}

export function publicHostListed(url: URL, hosts: readonly string[]): boolean {
  return publicWebListed(hosts) && url.port === '' && publicName(url.hostname);
}

export function publicHostRefused(url: URL, hosts: readonly string[]): boolean {
  return publicWebListed(hosts) && url.port === '' && !publicName(url.hostname);
}
