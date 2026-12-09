export function domainListed(host: string, domains: readonly string[]): boolean {
  return domains.some((domain) => host === domain || (domain.startsWith('*.') && host.endsWith(domain.slice(1))) || host.endsWith(`.${domain}`));
}
