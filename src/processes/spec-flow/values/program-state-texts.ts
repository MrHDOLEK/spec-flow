export const END_STATE_HOLD_MS = 2000;

export function questionsWaitingSign(specId: string, owner: string, count: number): string {
  return `${specId} ${owner}: ${count} question${count === 1 ? '' : 's'}`;
}

export function permissionWaitingSign(specId: string, owner: string, tool: string): string {
  return `${specId} ${owner}: ${tool}`;
}

export function wordsWaitingSign(specId: string, owner: string): string {
  return `${specId} ${owner}: your words`;
}

export function workingSign(specId: string): string {
  return `${specId} working`;
}

export function finishedSign(specId: string, who: string): string {
  return `${specId} ${who} done`;
}

export function runDoneSign(specId: string): string {
  return `${specId} done`;
}

export function runSuspendedSign(specId: string, stop: string, detail: string): string {
  return detail === '' ? `${specId} ${stop}` : `${specId} ${stop}: ${detail}`;
}

export function runFailedSign(specId: string, reason: string): string {
  return `${specId} failed: ${reason}`;
}
