import type { AnySpan, SpanOutputProcessor } from '@mastra/core/observability';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';

function redactedValue(value: unknown, redactor: Redactor, copies: WeakMap<object, unknown>): unknown {
  if (typeof value === 'string') return redactor.redact(value);
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  if (copies.has(value)) return copies.get(value);
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    copies.set(value, copy);
    for (const item of value) copy.push(redactedValue(item, redactor, copies));
    return copy;
  }
  const copy: Record<string, unknown> = {};
  copies.set(value, copy);
  for (const [key, item] of Object.entries(value)) copy[key] = redactedValue(item, redactor, copies);
  return copy;
}

export function redactedCopy<T>(value: T, redactor: Redactor): T {
  return redactedValue(value, redactor, new WeakMap()) as T;
}

function redactedText<T extends string | null | undefined>(text: T, redactor: Redactor): T {
  return (typeof text === 'string' ? redactor.redact(text) : text) as T;
}

export class SpanRedaction implements SpanOutputProcessor {
  readonly name = 'spec-run-span-redaction';
  readonly #redactor: Redactor;

  constructor(redactor: Redactor) {
    this.#redactor = redactor;
  }

  process(span?: AnySpan): AnySpan | undefined {
    if (!span) return span;
    const redact = <T>(value: T): T => redactedCopy(value, this.#redactor);
    span.name = this.#redactor.redact(span.name);
    span.input = redact(span.input);
    span.output = redact(span.output);
    span.attributes = redact(span.attributes);
    span.metadata = redact(span.metadata);
    span.errorInfo = redact(span.errorInfo);
    span.requestContext = redact(span.requestContext);
    span.inputPreview = redactedText(span.inputPreview, this.#redactor);
    span.outputPreview = redactedText(span.outputPreview, this.#redactor);
    span.errorPreview = redactedText(span.errorPreview, this.#redactor);
    return span;
  }

  async shutdown(): Promise<void> {}
}
