import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RUN_EVENT_METADATA } from './collector-export.ts';

export type ReceivedRequest = { path: string; headers: IncomingHttpHeaders; body: string };

export type OtlpReceiver = { endpoint: string; received: ReceivedRequest[]; close(): Promise<void> };

export async function otlpReceiver(answer = true): Promise<OtlpReceiver> {
  const received: ReceivedRequest[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      received.push({ path: request.url ?? '', headers: request.headers, body });
      if (answer) response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const LAST_EVENT_NAME = /^run (ended|suspended|interrupted)/;

type OtlpSpan = { name: string; attributes?: { key: string; value: { stringValue?: string } }[] };

type OtlpBody = { resourceSpans?: { scopeSpans?: { spans?: OtlpSpan[] }[] }[] };

type LastEvent = { name: string | undefined; status: string | undefined };

function sentSpans(request: ReceivedRequest): OtlpSpan[] {
  try {
    const body = JSON.parse(request.body) as OtlpBody;
    return (body.resourceSpans ?? []).flatMap((resource) => (resource.scopeSpans ?? []).flatMap((scope) => scope.spans ?? []));
  } catch {
    return [];
  }
}

function attributeOf(span: OtlpSpan, name: string): string | undefined {
  return span.attributes?.find((attribute) => attribute.key.endsWith(name))?.value.stringValue;
}

export function lastEvents(received: ReceivedRequest[]): LastEvent[] {
  return received
    .flatMap(sentSpans)
    .map((span) => ({ name: attributeOf(span, RUN_EVENT_METADATA.event), status: attributeOf(span, RUN_EVENT_METADATA.status) }))
    .filter((event) => LAST_EVENT_NAME.test(event.name ?? ''));
}
