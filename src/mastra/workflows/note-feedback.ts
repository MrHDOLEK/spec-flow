import { filledLines } from '../../processes/spec-flow/values/index.ts';

export function feedbackLines(noteText: string | undefined): string[] {
  return filledLines(noteText, 'Feedback');
}

export function feedbackFirstLine(noteText: string | undefined): string {
  return feedbackLines(noteText)[0] ?? '';
}
