import { describe, expect, it } from 'vitest';
import { browserUrlRefusal } from '../../core/process-engine/rules/index.ts';
import { BROWSER_URL_REFUSALS } from '../../processes/spec-flow/values/index.ts';
import { type FetchedResponse, type GuardedRoute, type GuardedSocket, guardBrowserContext } from './route-guard.ts';

const HOSTS = ['localhost:5173', 'docs.example.com'];

type Fetched = { status: number; location?: string } | 'refused';

async function guardHandlers() {
  const handlers: { request?: (route: GuardedRoute<FetchedResponse>) => Promise<void>; socket?: (socket: GuardedSocket) => Promise<void> } = {};
  await guardBrowserContext(
    {
      route: async (_url, handler) => {
        handlers.request = handler;
      },
      routeWebSocket: async (_url, handler) => {
        handlers.socket = handler;
      },
    },
    HOSTS,
  );
  return handlers;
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

  it('browser: the route guard aborts an unlisted host, a redirect to one and a WebSocket to one', async () => {
    const handlers = await guardHandlers();
    const request = async (url: string, fetched: Fetched = { status: 200 }, resourceType = 'document') => {
      const seen: string[] = [];
      await handlers.request?.({
        request: () => ({ url: () => url, resourceType: () => resourceType }),
        abort: async (code) => {
          seen.push(`abort ${code}`);
        },
        continue: async () => {
          seen.push('continue');
        },
        fetch: async () => {
          seen.push('fetch');
          if (fetched === 'refused') throw new Error('connect ECONNREFUSED 127.0.0.1:5173');
          const headers: Record<string, string> = fetched.location === undefined ? {} : { Location: fetched.location };
          return { status: () => fetched.status, headers: () => headers };
        },
        fulfill: async () => {
          seen.push('fulfill');
        },
      });
      return seen.join(', ');
    };
    const socket = async (url: string) => {
      const seen: string[] = [];
      await handlers.socket?.({
        url: () => url,
        close: async ({ code }) => {
          seen.push(`close ${code}`);
        },
        connectToServer: () => seen.push('connect'),
      });
      return seen.join(', ');
    };
    expect(await request('http://example.org/x')).toBe('abort blockedbyclient');
    expect(await request('http://localhost:5173/')).toBe('fetch, fulfill');
    expect(await request('http://localhost:5173/go', { status: 302, location: 'http://127.0.0.1:4111/' })).toBe('fetch, abort blockedbyclient');
    expect(await request('http://localhost:5173/go', { status: 302, location: '/landed' })).toBe('fetch, fulfill');
    expect(await request('http://localhost:5173/down', 'refused')).toBe('fetch, abort failed');
    expect(await request('http://localhost:5173/go', { status: 302, location: 'http://[' })).toBe('fetch, abort failed');
    expect(await request('http://localhost:5173/events', { status: 200 }, 'eventsource')).toBe('continue');
    expect(await socket('ws://localhost:4111/socket')).toBe('close 1008');
    expect(await socket('ws://localhost:5173/socket')).toBe('connect');
  });
});
