import { browserUrlRefusal, socketUrlRefusal } from '#engine/rules';
import { BROWSER_URL_REFUSALS } from '#processes/spec-flow/values';

export type FetchedResponse = { status(): number; headers(): Record<string, string>; dispose(): Promise<void> };

type HopLimits = { headers?: Record<string, string>; maxRedirects: number; timeout: number };

type HopRequest = { url: string; turnedIntoGet: boolean; headers?: Record<string, string> };

type RoutedRequest = { url(): string; resourceType(): string; method(): string; headers(): Record<string, string> };

export type GuardedRoute<Response extends FetchedResponse> = {
  request(): RoutedRequest;
  abort(errorCode?: string): Promise<void>;
  fetch(options: HopLimits & { url: string }): Promise<Response>;
  fulfill(options: { response: Response }): Promise<void>;
};

export type GuardedSocket = {
  url(): string;
  close(options: { code: number; reason: string }): Promise<void>;
  connectToServer(): unknown;
};

type BodilessFetch<Response extends FetchedResponse> = { fetch(url: string, options: HopLimits & { method: string }): Promise<Response> };

export type GuardedContext<Response extends FetchedResponse> = {
  request: BodilessFetch<Response>;
  route(url: RegExp, handler: (route: GuardedRoute<Response>) => Promise<void>): Promise<unknown>;
  routeWebSocket(url: RegExp, handler: (socket: GuardedSocket) => Promise<void>): Promise<unknown>;
};

const EVERY_URL = /.*/;
const BLOCKED = 'blockedbyclient';
const FAILED = 'failed';
const HOP_TIMEOUT_MS = 30_000;
const NO_AUTOMATIC_FOLLOW = 0;
const STREAMED_TYPES: readonly string[] = ['eventsource'];
const GUARD_FAILED = 'the browser guard could not check this socket';
const POLICY_VIOLATION = 1008;
const REDIRECT_LIMIT = 20;
const SEE_OTHER = 303;
const MOVED_STATUSES = new Set([301, 302]);
const FOLLOWED_STATUSES = new Set([...MOVED_STATUSES, SEE_OTHER, 307, 308]);
const POST = 'POST';
const GET = 'GET';
const BODILESS_METHODS = new Set([GET, 'HEAD']);
const BODY_HEADERS: readonly string[] = ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length'];
const CREDENTIAL_HEADERS: readonly string[] = ['authorization', 'cookie'];

function redirectTarget(response: FetchedResponse, from: string): string | undefined {
  if (!FOLLOWED_STATUSES.has(response.status())) return undefined;
  const location = Object.entries(response.headers()).find(([name]) => name.toLowerCase() === 'location')?.[1];
  return location === undefined ? undefined : new URL(location, from).href;
}

function turnsIntoGet(status: number, method: string): boolean {
  return (status === SEE_OTHER && !BODILESS_METHODS.has(method)) || (MOVED_STATUSES.has(status) && method === POST);
}

function withoutHeaders(headers: Record<string, string>, dropped: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !dropped.includes(name.toLowerCase())));
}

function nextHop(hop: HopRequest, status: number, target: string, original: RoutedRequest): HopRequest {
  const turnedIntoGet = hop.turnedIntoGet || turnsIntoGet(status, original.method());
  const dropped = [...(turnedIntoGet ? BODY_HEADERS : []), ...(new URL(target).origin === new URL(hop.url).origin ? [] : CREDENTIAL_HEADERS)];
  if (dropped.length === 0) return { ...hop, url: target };
  return { url: target, turnedIntoGet, headers: withoutHeaders(hop.headers ?? original.headers(), dropped) };
}

function fetchedHop<Response extends FetchedResponse>(route: GuardedRoute<Response>, bodiless: BodilessFetch<Response>, hop: HopRequest): Promise<Response> {
  const limits: HopLimits = { ...(hop.headers === undefined ? {} : { headers: hop.headers }), maxRedirects: NO_AUTOMATIC_FOLLOW, timeout: HOP_TIMEOUT_MS };
  if (hop.turnedIntoGet) return bodiless.fetch(hop.url, { ...limits, method: GET });
  return route.fetch({ ...limits, url: hop.url });
}

async function followedHops<Response extends FetchedResponse>(route: GuardedRoute<Response>, bodiless: BodilessFetch<Response>, hosts: readonly string[], hop: HopRequest, followed: number): Promise<void> {
  const response = await fetchedHop(route, bodiless, hop);
  const target = redirectTarget(response, hop.url);
  if (target === undefined) return route.fulfill({ response });
  await response.dispose();
  if (followed >= REDIRECT_LIMIT || browserUrlRefusal(target, hosts, BROWSER_URL_REFUSALS) !== undefined) return route.abort(BLOCKED);
  return followedHops(route, bodiless, hosts, nextHop(hop, response.status(), target, route.request()), followed + 1);
}

async function guardedRequest<Response extends FetchedResponse>(route: GuardedRoute<Response>, bodiless: BodilessFetch<Response>, hosts: readonly string[]): Promise<void> {
  const request = route.request();
  const address = request.url();
  if (browserUrlRefusal(address, hosts, BROWSER_URL_REFUSALS) !== undefined) return route.abort(BLOCKED);
  if (STREAMED_TYPES.includes(request.resourceType())) return route.abort(BLOCKED);
  return followedHops(route, bodiless, hosts, { url: address, turnedIntoGet: false }, 0);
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
      () => guardedRequest(route, context.request, hosts),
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
