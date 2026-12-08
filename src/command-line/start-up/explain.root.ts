import { explainedLines, partKeysOf } from '../../core/process-engine/api/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { specFlow } from '../../processes/spec-flow/dsl/index.ts';
import { specFlowKeyedParts } from './keyed-parts.ts';

export async function explainedSpec(specId: string, redactor: Redactor): Promise<readonly string[]> {
  const keyed = await specFlowKeyedParts(redactor);
  return explainedLines(specFlow, partKeysOf(keyed), specId).map((line) => redactor.redact(line));
}
