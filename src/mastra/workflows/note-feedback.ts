import { filledLines } from '../../flow-record/note-format.ts';

export function feedbackLines(noteText: string | undefined): string[] {
  return filledLines(noteText, 'Feedback');
}

export function feedbackFirstLine(noteText: string | undefined): string {
  return feedbackLines(noteText)[0] ?? '';
}
