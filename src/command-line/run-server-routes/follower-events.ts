import type { ViewEvent } from '../../core/process-engine/api/index.ts';
import { type Redactor, redacted } from '../../lib/secret-redaction/index.ts';

export type SecretCheck = (markdown: string, redactor: Redactor) => boolean;

export function followerEvent(event: ViewEvent, redactor: Redactor, holdsSecret: SecretCheck): ViewEvent | undefined {
  if (event.kind === 'text-delta') return undefined;
  const shown = redacted(event, redactor);
  if (shown.kind === 'text' && holdsSecret(shown.text, redactor)) return { ...shown, plain: true };
  return shown;
}
