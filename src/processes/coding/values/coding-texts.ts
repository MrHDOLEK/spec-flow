import type { EngineResult, OpeningRefusal } from '#engine/values';
import type { LockPolicy } from '#lib/folder-lock';

export const REVIEW_APPROVED = 'approved';

export const NO_STOPS = 'a coding execution takes no stop from an agent';

export const NO_HAND_OFF = 'a coding execution takes no hand-off';

export const NOBODY_PRESENT = 'nobody is present to answer';

export function coderPrompt(task: string, sentBack: readonly string[]): string {
  const asked = `Make the change that the task ${task} asks for, in this working folder.`;
  return sentBack.length === 0 ? asked : [asked, 'The last round came back with these lines:', ...sentBack].join('\n');
}

export function reviewerPrompt(task: string): string {
  return `Review the change for the task ${task}. Write ${REVIEW_APPROVED} on the first line if it holds, or list the findings.`;
}

export const CODING_SUCCESS: EngineResult = { status: 'success' };

export const CODING_HUNG_UP: EngineResult = { status: 'suspended', stop: 'hang-up', detail: 'the coding execution was stopped between two steps' };

export const REVIEW_SILENT: EngineResult = { status: 'failed', reason: 'the reviewer ended with no text' };

export function roundsUsed(limit: number): EngineResult {
  return { status: 'failed', reason: `the coder used its ${limit} rounds and the change still does not hold` };
}

export function turnStopped(step: string, stop: string): EngineResult {
  return { status: 'suspended', stop, detail: `the ${step} turn ended ${stop}` };
}

export function turnFailed(step: string, reason: string): EngineResult {
  return { status: 'failed', reason: `the ${step} turn failed: ${reason}` };
}

export function codingRefusalText(key: string, refusal: OpeningRefusal): string {
  switch (refusal.kind) {
    case 'held':
      return `a coding execution for ${key} holds its lock`;
    case 'resumable':
      return `a coding execution for ${key} exists: ${refusal.status}`;
    case 'nothing-to-resume':
      return `no coding execution for ${key} waits to resume`;
    case 'another-started':
      return `another coding execution for ${key} started`;
    case 'guard':
      return `${key}: ${refusal.reason}`;
  }
}

export const CODING_LOCK_POLICY: LockPolicy = {
  holderFile: 'inside',
  liveHolderMs: Number.POSITIVE_INFINITY,
  strayOwnPid: 'dead',
  tries: 1,
  waitMs: 0,
  busy: (name) => new Error(`the coding lock ${name} is held`),
};
