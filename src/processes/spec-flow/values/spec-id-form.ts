import { z } from 'zod';
import type { SubjectForm } from '../../../core/process-engine/values/index.ts';

const SPEC_ID = /^[A-Z]{2,5}-[0-9]+$/;

export function isSpecId(value: unknown): value is string {
  return typeof value === 'string' && SPEC_ID.test(value);
}

export function badSpecId(value: unknown): string {
  return `bad spec ID: ${String(value)}`;
}

export const specIdSchema = z.string().regex(SPEC_ID, 'bad spec ID: not of the form AB-12');

export const SPEC_ID_FORM: SubjectForm = { holds: isSpecId, refusal: badSpecId };
