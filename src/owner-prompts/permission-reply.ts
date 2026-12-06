import type { PermissionOutcome } from './prompt-queue.ts';

export const OWNER_DENIED = 'The owner denied the call. Go on without it, or stop and say why.';
export const OWNER_AWAY_AT_PERMISSION = 'The owner is away. The run suspends; end your step.';

export type PermissionReply =
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string; interrupt?: boolean };

export function permissionReply(outcome: PermissionOutcome, input: Record<string, unknown>): PermissionReply {
  if (outcome.kind === 'allow') return { behavior: 'allow', updatedInput: input };
  if (outcome.kind === 'deny') return { behavior: 'deny', message: OWNER_DENIED };
  return { behavior: 'deny', message: OWNER_AWAY_AT_PERMISSION, interrupt: true };
}
