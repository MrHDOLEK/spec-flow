import { describe, expect, it } from 'vitest';
import { browserUrlRefusal, socketUrlRefusal } from '#engine/rules';
import { ANY_PUBLIC_HOST } from '#engine/values';
import { BROWSER_URL_REFUSALS } from '#processes/spec-flow/values';
import { type FetchedResponse, type GuardedRoute, type GuardedSocket, guardBrowserContext } from './route-guard.ts';

const HOSTS = ['localhost:5173', 'docs.example.com'];
const PUBLIC_WEB = [ANY_PUBLIC_HOST];

type Fetched = { status: number; location?: string } | 'refused' | 'slow';
type Answers = (url: string) => Fetched;
type RouteCall = { resourceType?: string; method?: string };
type HopCall = { url: string; method?: string; headers?: Record<string, string>; postData?: string; timeout: number; maxRedirects?: number };

const SENT_HEADERS = { accept: 'text/html', authorization: 'Bearer token', cookie: 'session=1', 'content-type': 'application/x-www-form-urlencoded' };
const SENT_BODY = 'a=b';
const OK: Answers = () => ({ status: 200 });
const PLAYWRIGHT_FOLLOWED_STATUSES = new Set([301, 302, 303, 307, 308]);
const PLAYWRIGHT_REDIRECT_LIMIT = 20;

function bodyText(body: string | undefined): string {
  if (body === undefined) return '';
  return body === '' ? ' with an empty body' : ' with the sent body';
}

async function routeTrail(url: string, answers: Answers = OK, call: RouteCall = {}): Promise<string[]> {
  const seen: string[] = [];
  const method = call.method ?? 'GET';
  const answered = (options: HopCall, target: string, followsLeft: number): FetchedResponse => {
    const answer = answers(target);
    if (answer === 'refused') throw new Error('connect ECONNREFUSED 127.0.0.1:5173');
    if (answer === 'slow' && Number.isFinite(options.timeout) && options.timeout > 0) {
      seen.push(`time out after ${options.timeout} ms`);
      throw new Error(`Timeout ${options.timeout}ms exceeded.`);
    }
    const status = answer === 'slow' ? 200 : answer.status;
    const location = answer === 'slow' ? undefined : answer.location;
    if (options.maxRedirects !== 0 && location !== undefined && PLAYWRIGHT_FOLLOWED_STATUSES.has(status)) {
      if (followsLeft === 0) throw new Error('Max redirect count exceeded');
      const next = new URL(location, target).href;
      seen.push(`follow automatically to ${next}`);
      return answered(options, next, followsLeft - 1);
    }
    const headers: Record<string, string> = location === undefined ? {} : { Location: location };
    return {
      status: () => status,
      headers: () => headers,
      dispose: async () => {
        seen.push(`dispose ${target}`);
      },
    };
  };
  const fetched = async (options: HopCall, body: string | undefined) => {
    seen.push(`fetch ${options.method ?? 'as sent'} ${options.url}${bodyText(body)}${options.headers === undefined ? '' : ` with headers ${Object.keys(options.headers).join(' ')}`}`);
    return answered(options, options.url, options.maxRedirects ?? PLAYWRIGHT_REDIRECT_LIMIT);
  };
  let guard: ((route: GuardedRoute<FetchedResponse>) => Promise<void>) | undefined;
  await guardBrowserContext(
    {
      request: { fetch: (target: string, options: Omit<HopCall, 'url'>) => fetched({ ...options, url: target }, options.postData) },
      route: async (_url, handler) => {
        guard = handler;
      },
      routeWebSocket: async () => undefined,
    },
    HOSTS,
  );
  await guard?.({
    request: () => ({ url: () => url, resourceType: () => call.resourceType ?? 'document', method: () => method, headers: () => SENT_HEADERS }),
    abort: async (code) => {
      seen.push(`abort ${code}`);
    },
    fetch: (options: HopCall) => fetched(options, options.postData ?? (method === 'POST' ? SENT_BODY : undefined)),
    fulfill: async () => {
      seen.push('fulfill');
    },
  });
  return seen;
}

async function routed(url: string, answers: Answers = OK, call: RouteCall = {}): Promise<string[]> {
  return (await routeTrail(url, answers, call)).filter((line) => !line.startsWith('dispose '));
}

async function socketGuard(): Promise<(socket: GuardedSocket) => Promise<void>> {
  let guard: ((socket: GuardedSocket) => Promise<void>) | undefined;
  await guardBrowserContext<FetchedResponse>(
    {
      request: { fetch: async () => ({ status: () => 200, headers: () => ({}), dispose: async () => undefined }) },
      route: async () => undefined,
      routeWebSocket: async (_url, handler) => {
        guard = handler;
      },
    },
    HOSTS,
  );
  if (guard === undefined) throw new Error('the guard routed no WebSocket');
  return guard;
}

function redirects(chain: Record<string, string>): Answers {
  return (url) => {
    const location = chain[url];
    return location === undefined ? { status: 200 } : { status: 302, location };
  };
}

describe('browser', () => {
  it('browser: only http and https to a listed host and port open, and a local host needs its port', () => {
    const urls = [
      'http://localhost:5173/app',
      'https://docs.example.com/page',
      'file:///Users/someone/.config/spec-run/configure.env',
      'javascript:alert(1)',
      'http://localhost:4111/',
      'http://localhost/',
      'https://docs.example.com:8443/',
      'https://example.org/',
    ];
    expect(urls.map((url) => `${url} ${browserUrlRefusal(url, HOSTS, BROWSER_URL_REFUSALS) === undefined ? 'opens' : 'refused'}`)).toEqual([
      'http://localhost:5173/app opens',
      'https://docs.example.com/page opens',
      'file:///Users/someone/.config/spec-run/configure.env refused',
      'javascript:alert(1) refused',
      'http://localhost:4111/ refused',
      'http://localhost/ refused',
      'https://docs.example.com:8443/ refused',
      'https://example.org/ refused',
    ]);
    expect(browserUrlRefusal('http://localhost/', ['localhost'], BROWSER_URL_REFUSALS)).toMatch(/does not list: localhost$/);
  });

  it('browser: the public web entry opens a public host on its default port and refuses a ported, local or private one', () => {
    const urls = [
      'https://example.org/page',
      'http://docs.example.com/',
      'https://93.184.215.14/',
      'https://example.org./',
      'http://fritz.box/',
      'https://example.homes/',
      'https://corp.example.com/',
      'https://example.org:8443/',
      'http://localhost/',
      'http://app.localhost/',
      'http://127.0.0.1/',
      'http://0.0.0.0/',
      'http://10.1.2.3/',
      'http://100.64.0.1/',
      'http://169.254.169.254/',
      'http://172.16.0.1/',
      'http://192.168.1.1/',
      'http://[::1]/',
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://router/',
      'http://printer.local/',
      'http://db.internal/',
      'http://nas.lan/',
      'http://box.home.arpa/',
      'http://localhost./',
      'http://app.localhost./',
      'http://localhost%2e/',
      'http://localhost../',
      'http://printer.local./',
      'http://db.internal./',
      'http://nas.lan./',
      'http://box.home.arpa./',
      'http://router./',
      'http://*/',
      'http://localhost.localdomain/',
      'http://x.localdomain/',
      'http://foo.home/',
      'http://foo.corp/',
      'http://x.intranet/',
      'http://x.private/',
      'http://x.private./',
      'http://198.18.0.1/',
      'http://198.19.255.254/',
      'http://192.0.0.8/',
      'http://224.0.0.1/',
      'http://239.255.255.250/',
      'http://240.0.0.1/',
      'http://255.255.255.255/',
      'http://[64:ff9b::a00:1]/',
      'http://[fec0::1]/',
      'http://[feff::1]/',
      'http://[ff02::1]/',
      'file:///etc/hosts',
    ];

    const reach = urls.map((url) => `${url} ${browserUrlRefusal(url, PUBLIC_WEB, BROWSER_URL_REFUSALS) === undefined ? 'opens' : 'refused'}`);

    expect(reach).toEqual([
      'https://example.org/page opens',
      'http://docs.example.com/ opens',
      'https://93.184.215.14/ opens',
      'https://example.org./ opens',
      'http://fritz.box/ opens',
      'https://example.homes/ opens',
      'https://corp.example.com/ opens',
      ...urls.slice(7).map((url) => `${url} refused`),
    ]);
  });

  it('browser: the public web entry names a local or private host apart from an unlisted port', () => {
    const refusals = ['http://10.0.0.1/', 'http://localhost./', 'https://example.org:8443/'].map((url) => browserUrlRefusal(url, PUBLIC_WEB, BROWSER_URL_REFUSALS));

    expect(refusals).toEqual([
      'a local or private host the browser does not open: 10.0.0.1',
      'a local or private host the browser does not open: localhost.',
      "a host and port the profile's browser.hosts does not list: example.org:8443",
    ]);
  });

  it('browser: a listed host with trailing dots keeps the port rule of a local name and opens its public name', () => {
    const cases = [
      ['http://localhost/', ['localhost.']],
      ['http://foo.localhost/', ['foo.localhost.']],
      ['https://docs.example.com/', ['docs.example.com.']],
    ] as const;

    const opened = cases.map(([url, hosts]) => `${url} ${browserUrlRefusal(url, hosts, BROWSER_URL_REFUSALS) === undefined ? 'opens' : 'refused'}`);

    expect(opened).toEqual(['http://localhost/ refused', 'http://foo.localhost/ refused', 'https://docs.example.com/ opens']);
  });

  it('browser: a host list without the public web entry keeps its listed reach', () => {
    const reach = (hosts: readonly string[]) => ['https://example.org/', 'https://docs.example.com/'].map((url) => browserUrlRefusal(url, hosts, BROWSER_URL_REFUSALS) === undefined);

    expect({ listed: reach(HOSTS), publicWeb: reach([...HOSTS, ANY_PUBLIC_HOST]) }).toEqual({ listed: [false, true], publicWeb: [true, true] });
  });

  it('browser: the public web entry opens a WebSocket to a public host on its default port only', () => {
    const sockets = ['wss://example.org/socket', 'ws://example.org/socket', 'wss://example.org:8443/socket', 'ws://localhost:4111/socket', 'ws://192.168.1.1/socket', 'ws://*/', 'wss://*/socket', 'https://example.org/'];

    const reach = sockets.map((url) => socketUrlRefusal(url, PUBLIC_WEB, BROWSER_URL_REFUSALS) === undefined);

    expect(reach).toEqual([true, true, false, false, false, false, false, false]);
  });

  it('browser: the route guard aborts an unlisted host, a redirect to one, an event stream and a WebSocket to one', async () => {
    const guard = await socketGuard();
    const socket = async (url: string) => {
      const seen: string[] = [];
      await guard({
        url: () => url,
        close: async ({ code }) => {
          seen.push(`close ${code}`);
        },
        connectToServer: () => seen.push('connect'),
      });
      return seen.join(', ');
    };

    const outcomes = {
      unlisted: await routed('http://example.org/x'),
      listed: await routed('http://localhost:5173/'),
      redirectToUnlisted: await routed('http://localhost:5173/go', redirects({ 'http://localhost:5173/go': 'http://127.0.0.1:4111/' })),
      down: await routed('http://localhost:5173/down', () => 'refused'),
      unreadableLocation: await routed('http://localhost:5173/go', () => ({ status: 302, location: 'http://[' })),
      eventStream: await routed('http://localhost:5173/events', OK, { resourceType: 'eventsource' }),
      unlistedSocket: await socket('ws://localhost:4111/socket'),
      listedSocket: await socket('ws://localhost:5173/socket'),
    };

    expect(outcomes).toEqual({
      unlisted: ['abort blockedbyclient'],
      listed: ['fetch as sent http://localhost:5173/', 'fulfill'],
      redirectToUnlisted: ['fetch as sent http://localhost:5173/go', 'abort blockedbyclient'],
      down: ['fetch as sent http://localhost:5173/down', 'abort failed'],
      unreadableLocation: ['fetch as sent http://localhost:5173/go', 'abort failed'],
      eventStream: ['abort blockedbyclient'],
      unlistedSocket: 'close 1008',
      listedSocket: 'connect',
    });
  });

  it('browser: the route guard fetches and judges each hop of a redirect and fulfills only the last answer', async () => {
    const chain = {
      'http://localhost:5173/a': '/b',
      'http://localhost:5173/b': 'https://docs.example.com/c',
      'https://docs.example.com/c': '/d',
      'http://localhost:5173/x': '/y',
      'http://localhost:5173/y': 'http://127.0.0.1:4111/two-hops',
    };

    const outcomes = {
      twoHops: await routed('http://localhost:5173/b', redirects(chain)),
      threeHops: await routed('http://localhost:5173/a', redirects(chain)),
      refusedSecondHop: await routed('http://localhost:5173/x', redirects(chain)),
    };

    expect(outcomes).toEqual({
      twoHops: [
        'fetch as sent http://localhost:5173/b',
        'fetch as sent https://docs.example.com/c with headers accept content-type',
        'fetch as sent https://docs.example.com/d with headers accept content-type',
        'fulfill',
      ],
      threeHops: [
        'fetch as sent http://localhost:5173/a',
        'fetch as sent http://localhost:5173/b',
        'fetch as sent https://docs.example.com/c with headers accept content-type',
        'fetch as sent https://docs.example.com/d with headers accept content-type',
        'fulfill',
      ],
      refusedSecondHop: ['fetch as sent http://localhost:5173/x', 'fetch as sent http://localhost:5173/y', 'abort blockedbyclient'],
    });
  });

  it('browser: the route guard aborts a redirect chain past twenty hops', async () => {
    const endless: Answers = (url) => ({ status: 307, location: `${url}x` });

    const seen = await routed('http://localhost:5173/x', endless);

    expect({ fetches: seen.filter((line) => line.startsWith('fetch')).length, last: seen.at(-1) }).toEqual({ fetches: 21, last: 'abort blockedbyclient' });
  });

  it('browser: a redirect hop that turns a form post into a get sends no body', async () => {
    const seeOther: Answers = (url) => (url.endsWith('/form') ? { status: 303, location: '/seen' } : url.endsWith('/seen') ? { status: 307, location: '/kept' } : { status: 200 });
    const temporary: Answers = (url) => (url.endsWith('/form') ? { status: 307, location: '/again' } : { status: 200 });

    const outcomes = {
      seeOther: await routed('http://localhost:5173/form', seeOther, { method: 'POST' }),
      temporary: await routed('http://localhost:5173/form', temporary, { method: 'POST' }),
    };

    expect(outcomes).toEqual({
      seeOther: [
        'fetch as sent http://localhost:5173/form with the sent body',
        'fetch GET http://localhost:5173/seen with headers accept authorization cookie',
        'fetch GET http://localhost:5173/kept with headers accept authorization cookie',
        'fulfill',
      ],
      temporary: ['fetch as sent http://localhost:5173/form with the sent body', 'fetch as sent http://localhost:5173/again with the sent body', 'fulfill'],
    });
  });

  it('browser: a redirect hop to another origin drops the Authorization and Cookie headers', async () => {
    const crossing: Answers = (url) => (url.endsWith('/form') ? { status: 307, location: 'https://docs.example.com/posted' } : url.endsWith('/here') ? { status: 302, location: '/there' } : { status: 200 });

    const outcomes = {
      otherOrigin: await routed('http://localhost:5173/form', crossing, { method: 'POST' }),
      sameOrigin: await routed('http://localhost:5173/here', crossing),
    };

    expect(outcomes).toEqual({
      otherOrigin: ['fetch as sent http://localhost:5173/form with the sent body', 'fetch as sent https://docs.example.com/posted with the sent body with headers accept content-type', 'fulfill'],
      sameOrigin: ['fetch as sent http://localhost:5173/here', 'fetch as sent http://localhost:5173/there', 'fulfill'],
    });
  });

  it('browser: the route guard follows only 301, 302, 303, 307 and 308 and fulfills any other answer with a location', async () => {
    const statuses = [300, 301, 302, 303, 304, 305, 306, 307, 308, 399];

    const followed = await Promise.all(statuses.map(async (status) => (await routed('http://localhost:5173/go', (url) => (url.endsWith('/go') ? { status, location: '/next' } : { status: 200 }))).length === 3));

    expect(Object.fromEntries(statuses.map((status, index) => [status, followed[index]]))).toEqual({
      300: false,
      301: true,
      302: true,
      303: true,
      304: false,
      305: false,
      306: false,
      307: true,
      308: true,
      399: false,
    });
  });

  it('browser: each hop has a timeout of 30 seconds, and a hop that times out aborts the request', async () => {
    const slowAfterSeeOther: Answers = (url) => (url.endsWith('/form') ? { status: 303, location: '/seen' } : 'slow');

    const outcomes = {
      firstHop: await routed('http://localhost:5173/slow', () => 'slow'),
      hopAsGet: await routed('http://localhost:5173/form', slowAfterSeeOther, { method: 'POST' }),
    };

    expect(outcomes).toEqual({
      firstHop: ['fetch as sent http://localhost:5173/slow', 'time out after 30000 ms', 'abort failed'],
      hopAsGet: ['fetch as sent http://localhost:5173/form with the sent body', 'fetch GET http://localhost:5173/seen with headers accept authorization cookie', 'time out after 30000 ms', 'abort failed'],
    });
  });

  it('browser: the route guard disposes each redirect answer before the next hop and before an abort', async () => {
    const chain = { 'http://localhost:5173/a': 'https://docs.example.com/b', 'https://docs.example.com/b': '/c', 'http://localhost:5173/x': 'http://127.0.0.1:4111/' };

    const outcomes = {
      followed: await routeTrail('http://localhost:5173/a', redirects(chain)),
      refused: await routeTrail('http://localhost:5173/x', redirects(chain)),
    };

    expect(outcomes).toEqual({
      followed: [
        'fetch as sent http://localhost:5173/a',
        'dispose http://localhost:5173/a',
        'fetch as sent https://docs.example.com/b with headers accept content-type',
        'dispose https://docs.example.com/b',
        'fetch as sent https://docs.example.com/c with headers accept content-type',
        'fulfill',
      ],
      refused: ['fetch as sent http://localhost:5173/x', 'dispose http://localhost:5173/x', 'abort blockedbyclient'],
    });
  });
});
