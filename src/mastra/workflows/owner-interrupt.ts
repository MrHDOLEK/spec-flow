import type { ActorStep } from '../../actor-launch/actor-launch.ts';

export const OWNER_INTERRUPTED = 'owner interrupted';
export const OWNER_WORDS_DETAIL = "interrupted, waiting for the owner's words";

const LET_GO_ON = 'The owner interrupted you and let you go on.';
const INTERRUPTED = 'The owner interrupted you.';
const CUT_TOOL = 'A tool call may have stopped part-way. Check the state of the files before you go on.';

export function interruptedInstruction(words: string): string {
  const told = words.trim();
  if (told === '') return `${LET_GO_ON} ${CUT_TOOL}`;
  return `${INTERRUPTED}\n\nowner told: ${told}\n\n${CUT_TOOL}`;
}

export function resumedStep(step: ActorStep, sessionId: string, prompt: string): ActorStep {
  if (sessionId === '') return { ...step, prompt: `${step.prompt}\n\n${prompt}` };
  return { ...step, resumeSession: sessionId, prompt };
}
