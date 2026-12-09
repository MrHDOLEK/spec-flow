export const SUBJECT_PARAM = 'key';

export const HOST_KEY_PARAM = 'hostKey';

export type RouteMethod = 'GET' | 'POST';

export type JsonStatus = 200 | 400 | 404 | 409;

export type RouteRequest = {
  param(name: string): string | undefined;
  json(): Promise<unknown>;
  readonly signal: AbortSignal;
};

export type RouteReply =
  | { readonly kind: 'json'; readonly status: JsonStatus; readonly body: unknown }
  | { readonly kind: 'stream'; readonly body: ReadableStream<Uint8Array>; readonly headers: Readonly<Record<string, string>> };

export type OwnRoute = {
  readonly kind: 'own';
  readonly method: RouteMethod;
  readonly path: string;
  readonly open: boolean;
  reply(request: RouteRequest): Promise<RouteReply>;
};

export type HostRole = 'start' | 'cancel';

export type HostRoute = {
  readonly kind: 'host';
  readonly method: RouteMethod;
  readonly path: string;
  readonly role?: HostRole;
  readonly subjectField?: string;
};

export type ServedRoute = OwnRoute | HostRoute;

export type RouteTable = readonly ServedRoute[];
