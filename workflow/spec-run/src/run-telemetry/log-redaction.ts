import type { LogEvent } from '@mastra/core/observability';
import { MastraStorageExporter } from '@mastra/observability';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { redactedCopy } from './span-redaction.ts';

export class LogRedactingStorageExporter extends MastraStorageExporter {
  readonly #redactor: Redactor | undefined;

  constructor(redactor: Redactor | undefined) {
    super();
    this.#redactor = redactor;
  }

  override onLogEvent(event: LogEvent): Promise<void> {
    if (!this.#redactor) return super.onLogEvent(event);
    return super.onLogEvent({ ...event, log: redactedCopy(event.log, this.#redactor) });
  }
}
