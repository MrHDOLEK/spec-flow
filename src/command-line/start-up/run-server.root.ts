import { HOST_KEY_PARAM, type RouteTable, SUBJECT_PARAM } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { HostedRuns, LocalWiring } from './local-run-wiring.ts';
import { type RunStore, SPEC_TRACE_KEY } from '../../processes/spec-flow/api/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { PROMPT_PARAM, type ReplyPlace, routeReplies } from '../run-server-routes/index.ts';
import { servedWiring } from './served-run-wiring.ts';
import { specRunWorkflows } from './spec-run-workflow.ts';

const HEALTH_PATH = '/health';
export const RUNS_PATH = '/spec-run/runs';
export const WORKFLOW_PATH = '/api/workflows/specRun';
export const SERVER_PATHS = { executions: RUNS_PATH, workflow: WORKFLOW_PATH } as const;

const HISTORY_LINES = 200;
const PROGRESS_POLL_MS = 250;

function workflowHost() {
  return import('../../bridges/workflow-host/index.ts');
}

function runServerClient() {
  return import('../../adapters/run-server-client/index.ts');
}

type WorkflowHost = Awaited<ReturnType<typeof workflowHost>>;
type HostServeOptions = Parameters<WorkflowHost['serveHost']>[0];

export class ServeRefused extends Error {}

export type RunServerOptions = {
  token: string;
  host: string;
  port: number;
  storeUrl: string;
  observabilityFile?: string | undefined;
  store: RunStore;
  secretNames: string[];
  wiring: LocalWiring;
  served: HostedRuns;
  redactor: Redactor;
  home: string;
  telemetry: HostServeOptions['telemetry'];
  secrets: HostServeOptions['secrets'];
  pollMs?: number;
};

export type RunServer = { url: string; mastra: Awaited<ReturnType<WorkflowHost['serveHost']>>['mastra']; close(): Promise<void> };

export function runRouteTable(parts: ReplyPlace): RouteTable {
  const reply = routeReplies(parts);
  const execution = `${RUNS_PATH}/:${SUBJECT_PARAM}`;
  const hostRun = `/runs/:${HOST_KEY_PARAM}`;
  return [
    { kind: 'own', method: 'GET', path: HEALTH_PATH, open: true, reply: reply.health },
    { kind: 'own', method: 'GET', path: RUNS_PATH, open: false, reply: reply.rows },
    { kind: 'own', method: 'GET', path: `${execution}/prompts`, open: false, reply: reply.prompts },
    { kind: 'own', method: 'POST', path: `${execution}/prompts/:${PROMPT_PARAM}`, open: false, reply: reply.answer },
    { kind: 'own', method: 'POST', path: `${execution}/lines`, open: false, reply: reply.lines },
    { kind: 'own', method: 'POST', path: `${execution}/interrupt`, open: false, reply: reply.interrupt },
    { kind: 'own', method: 'POST', path: `${execution}/mode`, open: false, reply: reply.mode },
    { kind: 'own', method: 'GET', path: `${execution}/progress`, open: false, reply: reply.progress },
    { kind: 'host', method: 'POST', path: '/create-run' },
    { kind: 'host', method: 'POST', path: '/start-async', role: 'start', subjectField: 'specId' },
    { kind: 'host', method: 'GET', path: '/runs' },
    { kind: 'host', method: 'GET', path: hostRun },
    { kind: 'host', method: 'POST', path: `${hostRun}/cancel`, role: 'cancel' },
    { kind: 'host', method: 'POST', path: '/observe' },
  ];
}

export async function startRunServer(options: RunServerOptions): Promise<RunServer> {
  const client = await runServerClient();
  if (!client.isLocalHost(options.host)) throw new ServeRefused(client.notLocal(options.host));
  const { hostMastra, serveHost, shutdownWithin, storedRows } = await workflowHost();
  const { markdownHoldsSecret } = await import('../../bridges/terminal-view/index.ts');
  const { followProgress, progressLogPath } = await import('../../adapters/progress-log-file/index.ts');
  const { specRunHost, storedRunRow } = await import('../../processes/spec-flow/api/index.ts');
  const { localRunWiring } = await import('./local-run-wiring.ts');
  const { served, store, home } = options;
  const workflows = await specRunWorkflows();
  const routes = runRouteTable({
    executions: served,
    rows: () => storedRows(served, { every: () => store.every(), rowOf: (snapshot) => storedRunRow(snapshot, options.wiring.claims.opening.statusOf(snapshot)) }),
    redactor: options.redactor,
    holdsSecret: markdownHoldsSecret,
    followLines: (key, print, signal) => followProgress({ path: progressLogPath(home, key), print, signal, lines: HISTORY_LINES, pollMs: options.pollMs ?? PROGRESS_POLL_MS }),
  });
  const server = await serveHost({
    token: options.token,
    tokenName: client.SERVE_TOKEN_NAME,
    host: options.host,
    port: options.port,
    traceKey: SPEC_TRACE_KEY,
    secretNames: options.secretNames,
    hostOf: (meter, decided) => specRunHost(servedWiring(served, localRunWiring({ ...options.wiring, meter }), decided)),
    served,
    redactor: options.redactor,
    telemetry: options.telemetry,
    secrets: options.secrets,
    routes,
    hostPath: WORKFLOW_PATH,
    subjectForm: specFlow.subjectForm,
    mastraOf: (place) => hostMastra(options.storeUrl, workflows, { ...place, observabilityFile: options.observabilityFile }),
    shutdown: (mastra) => shutdownWithin(mastra),
  });
  return { url: client.serverUrl(options.host, server.port), mastra: server.mastra, close: () => server.close() };
}
