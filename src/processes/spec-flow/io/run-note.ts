import { ACTORS, ANSWERING_ACTOR, CHECKING_ACTOR, type ClosingActor, isActor, QUESTION_ANSWERED } from '../values/index.ts';
import { feedbackFirstLine } from '../reducers/index.ts';
import type { FlowRecord } from './spec-records.port.ts';

type NoteReader = Pick<FlowRecord, 'noteText' | 'spec'>;

export async function closingActor(record: NoteReader): Promise<ClosingActor> {
  return feedbackFirstLine(await record.noteText(ANSWERING_ACTOR)).startsWith(QUESTION_ANSWERED) ? ANSWERING_ACTOR : CHECKING_ACTOR;
}

export async function runNote(record: NoteReader, running: string): Promise<string> {
  const closing = await closingActor(record);
  const candidates = [running, (await record.spec()).step, closing, ...[...ACTORS].reverse()].filter(isActor);
  for (const actor of candidates) {
    if ((await record.noteText(actor)) !== undefined) return actor;
  }
  return closing;
}
