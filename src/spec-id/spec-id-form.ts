import { z } from 'zod';

const SPEC_ID = /^[A-Z]{2,5}-[0-9]+$/;

export function isSpecId(value: unknown): value is string {
  return typeof value === 'string' && SPEC_ID.test(value);
}

export function badSpecId(value: unknown): string {
  return `bad spec ID: ${String(value)}`;
}

export const specIdSchema = z.string().regex(SPEC_ID, 'bad spec ID: not of the form AB-12');
