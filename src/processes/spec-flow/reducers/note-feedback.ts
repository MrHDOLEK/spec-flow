import { FEEDBACK_SECTION, filledLines } from '../values/index.ts';

export function feedbackLines(noteText: string | undefined): string[] {
  return filledLines(noteText, FEEDBACK_SECTION);
}

export function feedbackFirstLine(noteText: string | undefined): string {
  return feedbackLines(noteText)[0] ?? '';
}
