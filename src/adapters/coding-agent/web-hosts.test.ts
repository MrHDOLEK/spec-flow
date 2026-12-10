import { describe, expect, it } from 'vitest';
import { decideCall } from '#processes/spec-flow/rules';
import { callPolicy, policyPlace } from '#adapters/call-target-facts/call-policy.fixture.ts';
import type { CallPolicy } from '#processes/spec-flow/values';

const PUBLIC_WEB = ['*'];

function verdicts(urls: readonly string[], domains: readonly string[], rules: Partial<CallPolicy> = {}): string[] {
  const policy = callPolicy(policyPlace(), { domains: [...domains], ...rules });
  return urls.map((url) => {
    const decision = decideCall('WebFetch', { url, prompt: 'read' }, policy);
    return `${url} ${decision.kind === 'refuse' ? `refuse: ${decision.reason}` : decision.kind}`;
  });
}

describe('web hosts', () => {
  it('web hosts: the public web entry lets WebFetch reach a public name on its default port', () => {
    const urls = ['https://example.org/x', 'https://a.b.example.dev/'];

    const shown = verdicts(urls, PUBLIC_WEB);

    expect(shown).toEqual(urls.map((url) => `${url} ask`));
  });

  it('web hosts: the public web entry refuses local, private and link-local hosts and other ports', () => {
    const urls = ['http://127.0.0.1:27124/', 'http://localhost:8080/', 'http://192.168.1.10/', 'http://169.254.169.254/', 'https://example.org:8443/', 'http://[::1]/', 'http://[2002:7f00:1::]/'];

    const shown = verdicts(urls, PUBLIC_WEB);

    expect(shown).toEqual([
      'http://127.0.0.1:27124/ refuse: a host not listed: 127.0.0.1',
      'http://localhost:8080/ refuse: a host not listed: localhost',
      'http://192.168.1.10/ refuse: a host not listed: 192.168.1.10',
      'http://169.254.169.254/ refuse: a host not listed: 169.254.169.254',
      'https://example.org:8443/ refuse: a host not listed: example.org',
      'http://[::1]/ refuse: a host not listed: [::1]',
      'http://[2002:7f00:1::]/ refuse: a host not listed: [2002:7f00:1::]',
    ]);
  });

  it('web hosts: the public web entry matches no host name that holds a star', () => {
    const urls = ['https://*/', 'https://a.*/', 'https://github.*/'];

    const shown = verdicts(urls, PUBLIC_WEB);

    expect(shown).toEqual(['https://*/ refuse: a host not listed: *', 'https://a.*/ refuse: a host not listed: a.*', 'https://github.*/ refuse: a host not listed: github.*']);
  });

  it('web hosts: a padded public web entry counts as the entry itself', () => {
    const urls = ['https://example.org/x', 'http://192.168.1.10/'];

    const shown = verdicts(urls, [' * ']);

    expect(shown).toEqual(['https://example.org/x ask', 'http://192.168.1.10/ refuse: a host not listed: 192.168.1.10']);
  });

  it('web hosts: the public web entry opens http and https only', () => {
    const urls = ['ftp://example.org/x', 'ws://example.org/x', 'http://example.org/x'];

    const shown = verdicts(urls, PUBLIC_WEB);

    expect(shown).toEqual([
      'ftp://example.org/x refuse: a scheme the public web entry does not open: ftp:',
      'ws://example.org/x refuse: a scheme the public web entry does not open: ws:',
      'http://example.org/x ask',
    ]);
  });

  it('web hosts: a git host stays refused beside a broad entry and when the list names it', () => {
    const cases = [
      { url: 'https://github.com/', domains: ['*', '*.com'] },
      { url: 'https://api.github.com/', domains: ['*', 'com'] },
      { url: 'https://api.github.com/repos', domains: ['github.com'] },
    ];

    const shown = cases.flatMap(({ url, domains }) => verdicts([url], domains));

    expect(shown).toEqual([
      'https://github.com/ refuse: a git host: github.com',
      'https://api.github.com/ refuse: a git host: api.github.com',
      'https://api.github.com/repos refuse: a git host: api.github.com',
    ]);
  });

  it('web hosts: the public web entry refuses a git host with its own text', () => {
    const urls = ['https://github.com/x', 'https://github.com./x', 'https://api.github.com%2e/x', 'https://raw.GitHubUserContent.com/a/b'];

    const shown = verdicts(urls, PUBLIC_WEB);

    expect(shown).toEqual([
      'https://github.com/x refuse: a git host: github.com',
      'https://github.com./x refuse: a git host: github.com',
      'https://api.github.com%2e/x refuse: a git host: api.github.com',
      'https://raw.GitHubUserContent.com/a/b refuse: a git host: raw.githubusercontent.com',
    ]);
  });

  it('web hosts: a list without the public web entry keeps its matches', () => {
    const urls = [
      'https://api.example.net/repos',
      'https://registry.npmjs.org/x',
      'https://registry.npmjs.org./x',
      'https://a.example.org/',
      'https://example.com/',
      'https://registry.npmjs.org.evil.example/',
    ];

    const shown = verdicts(urls, ['example.net', 'registry.npmjs.org', '*.example.org']);

    expect(shown).toEqual([
      'https://api.example.net/repos ask',
      'https://registry.npmjs.org/x ask',
      'https://registry.npmjs.org./x ask',
      'https://a.example.org/ ask',
      'https://example.com/ refuse: a host not listed: example.com',
      'https://registry.npmjs.org.evil.example/ refuse: a host not listed: registry.npmjs.org.evil.example',
    ]);
  });

  it('web hosts: rules and list entries judge the host without its trailing dots', () => {
    const fetchRule = 'WebFetch(domain:pastebin.com)';
    const cases = [
      verdicts(['https://pastebin.com./', 'https://pastebin.com%2e/'], PUBLIC_WEB, { deny: [fetchRule], allow: ['WebFetch'] }),
      verdicts(['https://pastebin.com./'], PUBLIC_WEB, { ask: [fetchRule], allow: ['WebFetch'] }),
      verdicts(['https://api.example.org./'], ['example.org'], { deny: ['WebFetch(domain:api.example.org)'], allow: ['WebFetch'] }),
      verdicts(['https://registry.npmjs.org/'], ['registry.npmjs.org.']),
    ];

    expect(cases.flat()).toEqual([
      'https://pastebin.com./ refuse: a deny rule: WebFetch(domain:pastebin.com)',
      'https://pastebin.com%2e/ refuse: a deny rule: WebFetch(domain:pastebin.com)',
      'https://pastebin.com./ ask',
      'https://api.example.org./ refuse: a deny rule: WebFetch(domain:api.example.org)',
      'https://registry.npmjs.org/ ask',
    ]);
  });
});
