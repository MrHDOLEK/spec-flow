import type { PermissionOutcome } from '../../../core/process-engine/values/index.ts';

export const OWNER_DENIED = 'The owner denied the call. Go on without it, or stop and say why.';
export const OWNER_AWAY_AT_PERMISSION = 'The owner is away. The run suspends; end your step.';
export const OWNER_INTERRUPTED_CALL = 'the owner interrupted';

export function permissionAskedLine(detail: string): string {
  return `permission asked: ${detail}`;
}

export function permissionAnswerLine(inputHash: string, outcome: PermissionOutcome): string | undefined {
  if (outcome.kind === 'allow') return `owner allowed ${inputHash}`;
  if (outcome.kind === 'deny') return `owner denied ${inputHash}`;
  if (outcome.kind === 'withdrawn') return `permission withdrawn ${inputHash}: ${OWNER_INTERRUPTED_CALL}`;
  return undefined;
}
