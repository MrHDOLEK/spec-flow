import type { TurnRole } from '../../../core/process-engine/values/index.ts';

const STEP_LINES: Record<string, string> = {
  work: 'work written',
  clarify: 'clarify answered',
  settle: 'critique settled',
  feedback: 'feedback written',
};

export function requiredLine(role: TurnRole, step: string): string | undefined {
  return role === 'actor' ? STEP_LINES[step] : undefined;
}

export function sentBack(line: string): string {
  return `Your step is not done: your note's log has no "${line}" line from this step. Finish the step as your brief says, log ${line} with note_log, then end.`;
}
