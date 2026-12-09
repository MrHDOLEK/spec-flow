import { browserUrlRefusal, socketUrlRefusal } from '../../core/process-engine/rules/index.ts';
import { BROWSER_URL_REFUSALS } from '../../processes/spec-flow/values/index.ts';

export type FetchedResponse = { status(): number; headers(): Record<string, string> };

export type GuardedRoute<Response extends FetchedResponse> = {
  request(): { url(): string; resourceType(): string };
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
  fetch(options: { maxRedirects: number; timeout: number }): Promise<Response>;
  fulfill(options: { response: Response }): Promise<void>;
};

export type GuardedSocket = {
  url(): string;
  close(options: { code: number; reason: string }): Promise<void>;
  connectToServer(): unknown;
};

export type GuardedContext<Response extends FetchedResponse> = {
  route(url: RegExp, handler: (route: GuardedRoute<Response>) => Promise<void>): Promise<unknown>;
  routeWebSocket(url: RegExp, handler: (socket: GuardedSocket) => Promise<void>): Promise<unknown>;
};

const EVERY_URL = /.*/;
const BLOCKED = 'blockedbyclient';
const FAILED = 'failed';
const NO_TIMEOUT = 0;
const STREAMED_TYPES: readonly string[] = ['eventsource'];
const GUARD_FAILED = 'the browser guard could not check this socket';
const POLICY_VIOLATION = 1008;
const FIRST_REDIRECT = 300;
const LAST_REDIRECT = 399;

function redirectTarget(response: FetchedResponse, from: string): string | undefined {
  const status = response.status();
  if (status < FIRST_REDIRECT || status > LAST_REDIRECT) return undefined;
  const location = Object.entries(response.headers()).find(([name]) => name.toLowerCase() === 'location')?.[1];
  return location === undefined ? undefined : new URL(location, from).href;
}

async function guardedRequest<Response extends FetchedResponse>(route: GuardedRoute<Response>, hosts: readonly string[]): Promise<void> {
  const request = route.request();
  const address = request.url();
  if (browserUrlRefusal(address, hosts, BROWSER_URL_REFUSALS) !== undefined) return route.abort(BLOCKED);
  if (STREAMED_TYPES.includes(request.resourceType())) return route.continue();
  const response = await route.fetch({ maxRedirects: 0, timeout: NO_TIMEOUT });
  const target = redirectTarget(response, address);
  if (target !== undefined && browserUrlRefusal(target, hosts, BROWSER_URL_REFUSALS) !== undefined) return route.abort(BLOCKED);
  return route.fulfill({ response });
}

async function guardedSocket(socket: GuardedSocket, hosts: readonly string[]): Promise<void> {
  const refused = socketUrlRefusal(socket.url(), hosts, BROWSER_URL_REFUSALS);
  if (refused !== undefined) return socket.close({ code: POLICY_VIOLATION, reason: refused });
  socket.connectToServer();
}

async function failClosed(guard: () => Promise<void>, refuse: () => Promise<void>): Promise<void> {
  try {
    await guard();
  } catch {
    await refuse().catch(() => undefined);
  }
}

export async function guardBrowserContext<Response extends FetchedResponse>(context: GuardedContext<Response>, hosts: readonly string[]): Promise<void> {
  await context.route(EVERY_URL, (route) =>
    failClosed(
      () => guardedRequest(route, hosts),
      () => route.abort(FAILED),
    ),
  );
  await context.routeWebSocket(EVERY_URL, (socket) =>
    failClosed(
      () => guardedSocket(socket, hosts),
      () => socket.close({ code: POLICY_VIOLATION, reason: GUARD_FAILED }),
    ),
  );
}
