import type { ShownPermission, TurnRole } from '../../../core/process-engine/values/index.ts';

export const TURN_ROLE = {
  actor: 'actor',
  critic: 'critic',
  slice: 'slice',
  close: 'close',
  postmortem: 'postmortem',
} as const satisfies Record<TurnRole, TurnRole>;

export const RUN_OWNER = 'run';

export function notWorkingText(name: string): string {
  return `${name} is not working now`;
}

export function interruptingText(names: readonly string[]): string {
  return `interrupting ${names.join(', ')}`;
}

export function laneStartedLine(lane: string, worktree: string, sessionId: string): string {
  return `slice started: ${lane}: worktree ${worktree}, session ${sessionId}`;
}

export function permissionDetail(permission: ShownPermission, sessionId: string): string {
  return `${permission.tool}: ${permission.inputText} (input ${permission.inputHash}, session ${sessionId})`;
}

export function hungUpLine(cause: string): string {
  return `run interrupted: ${cause}`;
}
