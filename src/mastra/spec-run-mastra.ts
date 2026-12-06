import { basename, dirname, join } from 'node:path';
import { Mastra } from '@mastra/core';
import type { ObservabilityExporter, SpanOutputProcessor } from '@mastra/core/observability';
import { SimpleAuth } from '@mastra/core/server';
import { MastraCompositeStore, type PruneResult, type RetentionConfig } from '@mastra/core/storage';
import { ObservabilityStorageDuckDB } from '@mastra/duckdb';
import { LibSQLStore } from '@mastra/libsql';
import { Observability } from '@mastra/observability';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { type HangupExit, SHUTDOWN_LIMIT_MS } from '../owner-prompts/hangup.ts';
import { BriefDuckDBAccess } from '../run-telemetry/brief-duckdb-access.ts';
import { LogRedactingStorageExporter } from '../run-telemetry/log-redaction.ts';
import type { SpanMeter } from '../run-telemetry/span-meter.ts';
import { SpanRedaction } from '../run-telemetry/span-redaction.ts';
import { FIXED_SECRET_NAMES } from '../secret-source/secret-names.ts';
import { observabilityPath } from './store-path.ts';
import { specRun } from './workflows/spec-run.ts';

type MastraConfig = NonNullable<ConstructorParameters<typeof Mastra>[0]>;
type SpecRunWorkflows = MastraConfig['workflows'];
type SpecRunServer = NonNullable<MastraConfig['server']>;

export type MastraPlace = {
  server?: SpecRunServer;
  secretNames?: string[];
  redactor?: Redactor;
  meter?: SpanMeter;
  collector?: ObservabilityExporter;
  observabilityFile?: string | undefined;
};

export const STUDIO_HOST = '127.0.0.1';

const OBSERVABILITY_FILE = basename(observabilityPath());

const KEPT_DAYS = '30d';

export const STORE_RETENTION: RetentionConfig = {
  observability: { spans: { maxAge: KEPT_DAYS }, metrics: { maxAge: KEPT_DAYS }, logs: { maxAge: KEPT_DAYS } },
  workflows: { workflowSnapshot: { maxAge: '90d' }, runOwnership: { maxAge: '90d' } },
};

export const MASTRA_SENSITIVE_FIELDS = [
  'password',
  'token',
  'secret',
  'key',
  'apikey',
  'auth',
  'authorization',
  'bearer',
  'bearertoken',
  'jwt',
  'credential',
  'clientsecret',
  'privatekey',
  'refresh',
  'ssn',
];

const NO_MCP_ENDPOINT = { mcp: { enabled: false } } satisfies SpecRunServer;

const FILE_URL_PREFIX = 'file:';

export function studioServer(token: string): SpecRunServer {
  return { ...NO_MCP_ENDPOINT, host: STUDIO_HOST, auth: new SimpleAuth({ tokens: { [token]: { id: 'owner' } } }) };
}

export function observabilityFileBeside(storeUrl: string): string | undefined {
  if (!storeUrl.startsWith(FILE_URL_PREFIX)) return undefined;
  return join(dirname(storeUrl.slice(FILE_URL_PREFIX.length)), OBSERVABILITY_FILE);
}

function runStore(url: string, observabilityFile: string | undefined): MastraCompositeStore {
  const runs = new LibSQLStore({ id: 'spec-run', url });
  const domains = observabilityFile === undefined ? {} : { observability: new ObservabilityStorageDuckDB({ db: new BriefDuckDBAccess(observabilityFile) }) };
  return new MastraCompositeStore({ id: 'spec-run-store', default: runs, domains, retention: STORE_RETENTION });
}

function spanProcessors(place: MastraPlace): SpanOutputProcessor[] {
  return [...(place.meter ? [place.meter] : []), ...(place.redactor ? [new SpanRedaction(place.redactor)] : [])];
}

export function specRunMastra(url: string, workflows: SpecRunWorkflows = { specRun }, place: MastraPlace = {}): Mastra {
  const mastra = new Mastra({
    workflows,
    server: place.server ?? NO_MCP_ENDPOINT,
    storage: runStore(url, place.observabilityFile),
    recovery: { workflows: 'off' },
    observability: new Observability({
      configs: {
        local: {
          serviceName: 'spec-run',
          exporters: [new LogRedactingStorageExporter(place.redactor), ...(place.collector ? [place.collector] : [])],
          spanOutputProcessors: spanProcessors(place),
          logging: { level: 'info' },
        },
      },
      sensitiveDataFilter: { sensitiveFields: [...MASTRA_SENSITIVE_FIELDS, ...(place.secretNames ?? FIXED_SECRET_NAMES)] },
    }),
  });
  place.meter?.useMetrics(() => mastra.observability.getDefaultInstance()?.getMetricsContext?.());
  return mastra;
}

export const PRUNE_BATCHES = 20;

export async function pruneStore(mastra: Mastra): Promise<PruneResult[]> {
  return (await mastra.getStorage()?.prune({ maxBatches: PRUNE_BATCHES })) ?? [];
}

export async function shutdownWithin(mastra: Mastra, limitMs: number = SHUTDOWN_LIMIT_MS): Promise<'done' | 'timed out'> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => resolve('timed out'), limitMs);
  });
  try {
    return await Promise.race([mastra.shutdown().then(() => 'done' as const), limit]);
  } finally {
    clearTimeout(timer);
  }
}

export function exitAfterShutdown(mastra: () => Mastra | undefined, exit: (code: number) => void, limitMs: number = SHUTDOWN_LIMIT_MS): HangupExit {
  let exiting: Promise<void> | undefined;
  return (code) => {
    const running = mastra();
    exiting ??= (running ? shutdownWithin(running, limitMs) : Promise.resolve()).then(
      () => exit(code),
      () => exit(code),
    );
  };
}
