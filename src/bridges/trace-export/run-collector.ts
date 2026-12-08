import type { Redactor } from '../../lib/secret-redaction/index.ts';
import type { LivenessSource } from '../../core/process-engine/io/index.ts';
import { type CollectorExporter, type CollectorSecrets, collectorExporter, type TelemetrySettings } from './collector-export.ts';

export type CollectedWorkflow = { readonly id: string; readonly liveness: LivenessSource };

export async function runCollector(telemetry: TelemetrySettings, redactor: Redactor, secrets: CollectorSecrets, workflow: CollectedWorkflow): Promise<CollectorExporter | undefined> {
  if (!telemetry.otlp) return undefined;
  const collector = await collectorExporter(telemetry.otlp, { redactor, runWorkflowId: workflow.id }, secrets);
  collector.startHeartbeat(telemetry.heartbeatSeconds, workflow.liveness);
  return collector;
}
