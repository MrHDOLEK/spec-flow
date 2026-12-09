import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import type { Mastra } from '@mastra/core';
import type { ObservabilityExporter } from '@mastra/core/observability';
import { registerApiRoute, SimpleAuth } from '@mastra/core/server';
import { MastraServer } from '@mastra/hono';
import { type Context, Hono } from 'hono';
import type { OwnRoute, RouteReply, RouteRequest, RouteTable, SubjectForm } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { type CollectorSecrets, type HostOutcome, workflowCollector, SpanMeter } from '../trace-export/index.ts';
import type { HostedHangupDecided } from '../../core/process-engine/runtime/index.ts';
import { redactedBodies } from './redacted-bodies.ts';
import { routeAllowList, runRequests } from './route-allow-list.ts';
import type { HostedWorkflows } from './served-wiring.ts';
import { collectedWorkflow, useHost, type WorkflowHost } from './plan-workflow.ts';
import { tokenGuard } from './token-guard.ts';

const SERVER_CLOSED: HostOutcome = { status: 'interrupted' };

type HostServerConfig = NonNullable<ConstructorParameters<typeof Mastra>[0]>['server'];

export type HostMastraPlace = {
  server: HostServerConfig;
  secretNames: string[];
  redactor: Redactor;
  meter: SpanMeter;
  collector?: ObservabilityExporter;
};

export type HostServeOptions = {
  token: string;
  tokenName: string;
  host: string;
  port: number;
  traceKey: string;
  secretNames: readonly string[];
  hostOf(meter: SpanMeter['record'], decided: HostedHangupDecided | undefined): WorkflowHost;
  served: HostedWorkflows;
  redactor: Redactor;
  telemetry: Parameters<typeof workflowCollector>[0];
  secrets: CollectorSecrets;
  routes: RouteTable;
  hostPath: string;
  subjectForm: SubjectForm;
  mastraOf(place: HostMastraPlace): Mastra;
  shutdown(mastra: Mastra): Promise<unknown>;
};

export type HostServer = { port: number; mastra: Mastra; close(): Promise<void> };

function listen(app: Hono, host: string, port: number): Promise<{ port: number; close(): Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname: host, port }, (info: AddressInfo) => {
      resolve({
        port: info.port,
        close: () =>
          new Promise((closed) => {
            server.close(() => closed());
            if ('closeAllConnections' in server) server.closeAllConnections();
          }),
      });
    });
    server.once('error', reject);
  });
}

function requestOf(c: Context): RouteRequest {
  return {
    param: (name) => c.req.param(name),
    json: () => c.req.json().catch(() => undefined),
    signal: c.req.raw.signal,
  };
}

function answered(c: Context, reply: RouteReply): Response {
  return reply.kind === 'json' ? c.json(reply.body, reply.status) : new Response(reply.body, { headers: reply.headers });
}

function apiRoute(route: OwnRoute) {
  return registerApiRoute(route.path, {
    method: route.method,
    requiresAuth: !route.open,
    handler: async (c) => answered(c, await route.reply(requestOf(c))),
  });
}

export async function serveHost(options: HostServeOptions): Promise<HostServer> {
  options.redactor.remember(options.tokenName, options.token);
  const meter = new SpanMeter(options.traceKey);
  const collector = await workflowCollector(options.telemetry, options.redactor, options.secrets, collectedWorkflow);
  const host = options.hostOf(meter.record, collector && ((workflowRunId, outcome) => collector.hungUp(outcome, workflowRunId)));
  useHost(async () => host);
  const ownRoutes = options.routes.flatMap((route) => (route.kind === 'own' ? [apiRoute(route)] : []));
  const mastra = options.mastraOf({
    server: {
      host: options.host,
      port: options.port,
      mcp: { enabled: false },
      auth: new SimpleAuth({ tokens: { [options.token]: { id: 'owner' } } }),
      apiRoutes: ownRoutes,
      middleware: [runRequests(options.served, options.routes, options.subjectForm, options.hostPath)],
    },
    secretNames: [...options.secretNames, options.tokenName],
    redactor: options.redactor,
    meter,
    ...(collector ? { collector } : {}),
  });
  const app = new Hono();
  app.use('*', tokenGuard(options.token, options.routes));
  app.use('*', routeAllowList(options.routes, options.subjectForm, options.hostPath));
  app.use(`${options.hostPath}/*`, redactedBodies(options.redactor));
  await new MastraServer({ app, mastra }).init();
  const listening = await listen(app, options.host, options.port);
  return {
    port: listening.port,
    mastra,
    close: async () => {
      await listening.close();
      collector?.hungUp(SERVER_CLOSED);
      await options.shutdown(mastra);
    },
  };
}
