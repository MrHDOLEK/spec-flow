import { hostName } from './host-names.ts';

export function domainListed(host: string, domains: readonly string[]): boolean {
  const name = hostName(host);
  return domains.map(hostName).some((domain) => name === domain || (domain.startsWith('*.') && name.endsWith(domain.slice(1))) || name.endsWith(`.${domain}`));
}
