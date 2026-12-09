import { explainedLines, partKeysOf } from '#engine/api';
import type { Redactor } from '#lib/secret-redaction';
import { specFlow } from '#processes/spec-flow/dsl';
import { specFlowKeyedParts } from './keyed-parts.ts';

export async function explainedSpec(specId: string, redactor: Redactor): Promise<readonly string[]> {
  const keyed = await specFlowKeyedParts(redactor);
  return explainedLines(specFlow, partKeysOf(keyed), specId).map((line) => redactor.redact(line));
}
