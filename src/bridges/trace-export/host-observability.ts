import type { ObservabilityExporter, SpanOutputProcessor } from '@mastra/core/observability';
import { ObservabilityStorageDuckDB } from '@mastra/duckdb';
import { Observability } from '@mastra/observability';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { BriefDuckDBAccess } from './brief-duckdb-access.ts';
import { LogRedactingStorageExporter } from './log-redaction.ts';
import type { SpanMeter } from './span-meter.ts';
import { SpanRedaction } from './span-redaction.ts';

const MASTRA_SENSITIVE_FIELDS = [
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

type ObservedPlace = {
  readonly serviceName: string;
  readonly secretNames: readonly string[];
  readonly redactor?: Redactor | undefined;
  readonly meter?: SpanMeter | undefined;
  readonly collector?: ObservabilityExporter | undefined;
};

function spanProcessors(place: ObservedPlace): SpanOutputProcessor[] {
  return [...(place.meter ? [place.meter] : []), ...(place.redactor ? [new SpanRedaction(place.redactor)] : [])];
}

export function hostObservability(place: ObservedPlace): Observability {
  return new Observability({
    configs: {
      local: {
        serviceName: place.serviceName,
        exporters: [new LogRedactingStorageExporter(place.redactor), ...(place.collector ? [place.collector] : [])],
        spanOutputProcessors: spanProcessors(place),
        logging: { level: 'info' },
      },
    },
    sensitiveDataFilter: { sensitiveFields: [...MASTRA_SENSITIVE_FIELDS, ...place.secretNames] },
  });
}

export function observabilityStore(file: string): ObservabilityStorageDuckDB {
  return new ObservabilityStorageDuckDB({ db: new BriefDuckDBAccess(file) });
}
