import { hostName } from '#engine/rules';

const GIT_HOSTS = ['github.com', 'githubusercontent.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'sr.ht'];
const WILDCARD_START = /^\*\./;
const NETWORK_SCHEMES = new Set(['https:', 'ssh:', 'git+ssh:', 'ssh+git:']);
const URL_FORM = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;
const SCP_FORM = /^(?:[^@/:\s]+@)?([^/:\s[\]]+):(?!\/\/)(?!:)/;
const REMOTE_HELPER = '::';
const REPOSITORY_PATH = /^\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?(?:\/.*)?$/;

export function gitHost(domain: string): boolean {
  const host = hostName(domain).replace(WILDCARD_START, '');
  return GIT_HOSTS.some((git) => host === git || host.endsWith(`.${git}`));
}

export function gitHostDenies(): string[] {
  return GIT_HOSTS.flatMap((git) => [git, `*.${git}`]);
}

export function urlForm(word: string): boolean {
  return URL_FORM.test(word) || (!word.includes(REMOTE_HELPER) && SCP_FORM.test(word));
}

type NetworkPlace = { host: string; path: string };

function networkPlace(url: string): NetworkPlace | undefined {
  if (url.includes(REMOTE_HELPER)) return undefined;
  if (URL_FORM.test(url)) {
    try {
      const parsed = new URL(url);
      return NETWORK_SCHEMES.has(parsed.protocol) ? { host: parsed.hostname, path: parsed.pathname } : undefined;
    } catch {
      return undefined;
    }
  }
  const scp = SCP_FORM.exec(url);
  return scp?.[1] === undefined ? undefined : { host: scp[1], path: url.slice(scp[0].length) };
}

export function gitHostUrl(url: string): boolean {
  const place = networkPlace(url);
  return place !== undefined && gitHost(place.host);
}

export function hostedRepository(url: string): string | undefined {
  const place = networkPlace(url);
  if (place === undefined || !gitHost(place.host)) return undefined;
  const match = REPOSITORY_PATH.exec(place.path);
  return match?.[1] === undefined || match[2] === undefined ? undefined : `${match[1]}/${match[2]}`.toLowerCase();
}
