import type { EngineResult, ProgramState } from '#engine/values';
import {
  finishedSign,
  permissionWaitingSign,
  type QueuedPrompt,
  questionsWaitingSign,
  runDoneSign,
  runFailedSign,
  runSuspendedSign,
  wordsWaitingSign,
  workingSign,
} from '../values/index.ts';

export type SignFacts = {
  readonly specId: string;
  readonly waiting: readonly QueuedPrompt[];
  readonly working: number;
  readonly finished: string | undefined;
  readonly end?: EngineResult | undefined;
};

function waitingState(specId: string, prompt: QueuedPrompt): ProgramState {
  if (prompt.kind === 'permission') {
    return { state: 'blocked', kind: 'permission', text: permissionWaitingSign(specId, prompt.owner, prompt.permission.tool) };
  }
  const text = prompt.kind === 'question' ? questionsWaitingSign(specId, prompt.owner, prompt.questions.length) : wordsWaitingSign(specId, prompt.owner);
  return { state: 'blocked', kind: 'question', text };
}

function endState(specId: string, end: EngineResult): ProgramState | undefined {
  if (end.status === 'success' || end.status === 'continue') return { state: 'done', text: runDoneSign(specId) };
  if (end.status === 'suspended') return { state: 'blocked', kind: 'question', text: runSuspendedSign(specId, end.stop, end.detail) };
  if (end.status === 'failed') return { state: 'error', text: runFailedSign(specId, end.reason) };
  return undefined;
}

export function programStateOf(facts: SignFacts): ProgramState | undefined {
  if (facts.end) return endState(facts.specId, facts.end);
  const [first] = facts.waiting;
  if (first) return waitingState(facts.specId, first);
  if (facts.working > 0 || facts.finished === undefined) return { state: 'working', text: workingSign(facts.specId) };
  return { state: 'done', text: finishedSign(facts.specId, facts.finished) };
}
