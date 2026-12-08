import type { Redactor } from '../../lib/secret-redaction/index.ts';

type Decoded = { readonly json: unknown } | undefined;

function decoded(data: string): Decoded {
  try {
    return { json: JSON.parse(data) as unknown };
  } catch {
    return undefined;
  }
}

function heldJson(text: string): Decoded {
  const found = decoded(text);
  if (found === undefined) return undefined;
  const { json } = found;
  return typeof json === 'string' || (typeof json === 'object' && json !== null) ? found : undefined;
}

function redactedText(text: string, redactor: Redactor): string {
  const held = heldJson(text);
  if (held === undefined) return redactor.redact(text);
  const redacted = JSON.stringify(redactedJson(held.json, redactor));
  return redacted === JSON.stringify(held.json) ? redactor.redact(text) : redacted;
}

function redactedJson(value: unknown, redactor: Redactor): unknown {
  if (typeof value === 'string') return redactedText(value, redactor);
  if (Array.isArray(value)) return value.map((item: unknown) => redactedJson(item, redactor));
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [redactor.redact(key), redactedJson(item, redactor)]));
}

export function redactedData(data: string, redactor: Redactor): string {
  const found = decoded(data);
  if (found === undefined) return redactor.redact(data);
  return JSON.stringify(redactedJson(found.json, redactor));
}
