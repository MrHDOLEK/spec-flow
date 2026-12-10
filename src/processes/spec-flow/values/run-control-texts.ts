import type { ShownPermission, TurnRole } from '#engine/values';

export const TURN_ROLE = {
  actor: 'actor',
  critic: 'critic',
  slice: 'slice',
  close: 'close',
  postmortem: 'postmortem',
} as const satisfies Record<TurnRole, TurnRole>;

export const RUN_OWNER = 'run';

export const TOLD_WAITING = 'told, waiting: ';

export const LOG_WRITTEN = 'log: ';

export const SHOWN_KINDS: Readonly<Record<string, string>> = { [TOLD_WAITING]: 'gets your words at its next tool call: ' };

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

export function paneOpenedText(specId: string, agent: string): string {
  return `${agent} works in its own pane. Read it here with spec-run watch ${specId} --actor ${agent}`;
}

export function hungUpLine(cause: string): string {
  return `run interrupted: ${cause}`;
}
