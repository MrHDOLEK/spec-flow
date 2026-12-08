import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import type { Mastra } from '@mastra/core';
import { SimpleAuth } from '@mastra/core/server';
import { MastraServer } from '@mastra/hono';
import { Hono } from 'hono';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { type CollectorSecrets, type RunOutcome, runCollector, SpanMeter } from '../bridges/trace-export/index.ts';
import { shutdownWithin, specRunMastra } from '../mastra/spec-run-mastra.ts';
import type { RunWiring } from '../mastra/workflows/run-session.ts';
import type { RunStore } from '../mastra/workflows/run-store.ts';
import { collectedWorkflow, specRun, useRunWiring } from '../bridges/workflow-host/index.ts';
import type { RunConfiguration } from '../adapters/settings-files/index.ts';
import { isLocalHost, notLocal, serverUrl } from './local-hosts.ts';
import { routeAllowList, runRequests, WORKFLOW_PATH } from './route-allow-list.ts';
import { redactedBodies, runRoutes } from './run-routes.ts';
import type { ServedRuns } from './served-runs.ts';
import { tokenGuard } from './token-guard.ts';
import { SPEC_TRACE_KEY } from '../processes/spec-flow/values/index.ts';

export const SERVE_TOKEN_NAME = 'SPEC_RUN_SERVE_TOKEN';

export const SERVER_CLOSED: RunOutcome = { status: 'interrupted' };

export class ServeRefused extends Error {}

export type RunServerOptions = {
  token: string;
  host: string;
  port: number;
  storeUrl: string;
  observabilityFile?: string | undefined;
  store: RunStore;
  secretNames: string[];
  wiring: RunWiring;
  served: ServedRuns;
  redactor: Redactor;
  home: string;
  telemetry: RunConfiguration['telemetry'];
  secrets: CollectorSecrets;
  pollMs?: number;
};

export type RunServer = { url: string; mastra: Mastra; close(): Promise<void> };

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

export async function startRunServer(options: RunServerOptions): Promise<RunServer> {
  if (!isLocalHost(options.host)) throw new ServeRefused(notLocal(options.host));
  options.redactor.remember(SERVE_TOKEN_NAME, options.token);
  const meter = new SpanMeter(SPEC_TRACE_KEY);
  const collector = await runCollector(options.telemetry, options.redactor, options.secrets, collectedWorkflow);
  const wired = options.served.wired({ ...options.wiring, meter: meter.record }, collector && ((workflowRunId, outcome) => collector.hungUp(outcome, workflowRunId)));
  useRunWiring(async () => wired);
  const routes = runRoutes({ served: options.served, store: options.store, redactor: options.redactor, home: options.home, pollMs: options.pollMs });
  const mastra = specRunMastra(
    options.storeUrl,
    { specRun },
    {
      server: {
        host: options.host,
        port: options.port,
        mcp: { enabled: false },
        auth: new SimpleAuth({ tokens: { [options.token]: { id: 'owner' } } }),
        apiRoutes: routes,
        middleware: [runRequests(options.served)],
      },
      secretNames: [...options.secretNames, SERVE_TOKEN_NAME],
      redactor: options.redactor,
      meter,
      observabilityFile: options.observabilityFile,
      ...(collector ? { collector } : {}),
    },
  );
  const app = new Hono();
  app.use('*', tokenGuard(options.token));
  app.use('*', routeAllowList());
  app.use(`${WORKFLOW_PATH}/*`, redactedBodies(options.redactor));
  await new MastraServer({ app, mastra }).init();
  const listening = await listen(app, options.host, options.port);
  return {
    url: serverUrl(options.host, listening.port),
    mastra,
    close: async () => {
      await listening.close();
      collector?.hungUp(SERVER_CLOSED);
      await shutdownWithin(mastra);
    },
  };
}
