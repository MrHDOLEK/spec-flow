import type { FlowRecord } from '../../processes/spec-flow/io/index.ts';
import { ACTORS, isActor } from '../../processes/spec-flow/values/index.ts';
import { feedbackFirstLine } from './note-feedback.ts';

export type ClosingActor = 'analyst' | 'qa';

export const QUESTION_ANSWERED = 'question answered:';

type NoteReader = Pick<FlowRecord, 'noteText' | 'spec'>;

export async function closingActor(record: NoteReader): Promise<ClosingActor> {
  return feedbackFirstLine(await record.noteText('analyst')).startsWith(QUESTION_ANSWERED) ? 'analyst' : 'qa';
}

export async function runNote(record: NoteReader, running: string): Promise<string> {
  const closing = await closingActor(record);
  const candidates = [running, (await record.spec()).step, closing, ...[...ACTORS].reverse()].filter(isActor);
  for (const actor of candidates) {
    if ((await record.noteText(actor)) !== undefined) return actor;
  }
  return closing;
}
