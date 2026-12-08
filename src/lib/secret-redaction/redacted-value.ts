import type { Redactor } from './secret-redactor.ts';

export function redacted<T>(value: T, redactor: Redactor): T {
  if (typeof value === 'string') return redactor.redact(value) as T;
  if (Array.isArray(value)) return value.map((entry) => redacted(entry, redactor)) as T;
  if (value instanceof Date) return value;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redacted(entry, redactor)])) as T;
  }
  return value;
}
