import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import type { RunConfiguration } from '../run-configuration/configuration-schema.ts';
import { type CollectorExporter, type CollectorSecrets, collectorExporter } from '../run-telemetry/collector-export.ts';
import { openRunLiveness, specRun } from './workflows/spec-run.ts';

export async function runCollector(telemetry: RunConfiguration['telemetry'], redactor: Redactor, secrets: CollectorSecrets): Promise<CollectorExporter | undefined> {
  if (!telemetry.otlp) return undefined;
  const collector = await collectorExporter(telemetry.otlp, { redactor, runWorkflowId: specRun.id }, secrets);
  collector.startHeartbeat(telemetry.heartbeatSeconds, openRunLiveness);
  return collector;
}
