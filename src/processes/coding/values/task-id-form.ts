import type { SubjectForm } from '#engine/values';

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isTaskId(value: unknown): value is string {
  return typeof value === 'string' && TASK_ID.test(value);
}

function badTaskId(value: unknown): string {
  return `bad task ID: ${String(value)}`;
}

export const TASK_ID_FORM: SubjectForm = { holds: isTaskId, refusal: badTaskId };
