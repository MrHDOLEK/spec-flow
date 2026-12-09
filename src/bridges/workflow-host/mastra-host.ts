import { Mastra } from '@mastra/core';
import type { ObservabilityExporter } from '@mastra/core/observability';
import { SimpleAuth } from '@mastra/core/server';
import { MastraCompositeStore, type PruneResult, type RetentionConfig } from '@mastra/core/storage';
import { LibSQLStore } from '@mastra/libsql';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { type HangupExit, SHUTDOWN_LIMIT_MS } from '../../core/process-engine/runtime/index.ts';
import { hostObservability, observabilityStore, type SpanMeter } from '../trace-export/index.ts';

type MastraConfig = NonNullable<ConstructorParameters<typeof Mastra>[0]>;

export type HostedWorkflowSet = NonNullable<MastraConfig['workflows']>;

type MastraServer = NonNullable<MastraConfig['server']>;

export type MastraPlace = {
  secretNames: readonly string[];
  server?: MastraServer;
  redactor?: Redactor;
  meter?: SpanMeter;
  collector?: ObservabilityExporter;
  observabilityFile?: string | undefined;
};

export const STUDIO_HOST = '127.0.0.1';

const KEPT_DAYS = '30d';

const STORE_ID = 'spec-run';

export const STORE_RETENTION: RetentionConfig = {
  observability: { spans: { maxAge: KEPT_DAYS }, metrics: { maxAge: KEPT_DAYS }, logs: { maxAge: KEPT_DAYS } },
  workflows: { workflowSnapshot: { maxAge: '90d' }, runOwnership: { maxAge: '90d' } },
};

const NO_MCP_ENDPOINT = { mcp: { enabled: false } } satisfies MastraServer;

export function studioServer(token: string): MastraServer {
  return { ...NO_MCP_ENDPOINT, host: STUDIO_HOST, auth: new SimpleAuth({ tokens: { [token]: { id: 'owner' } } }) };
}

function hostStore(url: string, observabilityFile: string | undefined): MastraCompositeStore {
  const workflows = new LibSQLStore({ id: STORE_ID, url });
  const domains = observabilityFile === undefined ? {} : { observability: observabilityStore(observabilityFile) };
  return new MastraCompositeStore({ id: `${STORE_ID}-store`, default: workflows, domains, retention: STORE_RETENTION });
}

export function hostMastra(url: string, workflows: HostedWorkflowSet, place: MastraPlace): Mastra {
  const mastra = new Mastra({
    workflows,
    server: place.server ?? NO_MCP_ENDPOINT,
    storage: hostStore(url, place.observabilityFile),
    recovery: { workflows: 'off' },
    observability: hostObservability({ serviceName: STORE_ID, secretNames: place.secretNames, redactor: place.redactor, meter: place.meter, collector: place.collector }),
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
