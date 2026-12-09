import type { HandOffDocuments } from '../io/index.ts';
import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import { headingBlocks, sectionOf } from '../../../lib/markdown-sections/index.ts';

const BLOCK_HEADING = /^#{2,3} /;
const HIGH_HEADING = /^#{1,3} /m;

export const HAND_OFF_ACCEPTED = 'ok';

export type HandOffWrite = { document: string; name: string; text: string };

export type HandOffForm = { readonly section: string; heading(name: string): string; writtenLine(name: string): string };

function handOffRefusal(text: string): string | undefined {
  if (text.trim() === '') return 'refused: the hand-off is empty.';
  if (HIGH_HEADING.test(text)) return 'refused: a hand-off holds no heading of level 1 to 3. Use #### for its parts.';
  return undefined;
}

function withHandOff(work: string, heading: string, text: string): string {
  const block = [heading, '', text];
  const kept = headingBlocks(work.split('\n'), BLOCK_HEADING).map((lines) => (lines[0] === heading ? block : lines));
  if (!kept.some((lines) => lines[0] === heading)) kept.push(block);
  return kept.map((lines) => lines.join('\n').trim()).join('\n\n');
}

export async function writeHandOff(notes: HandOffDocuments, redactor: Redactor, form: HandOffForm, write: HandOffWrite): Promise<string> {
  const text = redactor.redact(write.text).trim();
  const refusal = handOffRefusal(text);
  if (refusal) return refusal;
  await notes.locked(write.document, async () => {
    const work = sectionOf((await notes.documentText(write.document)) ?? '', form.section).join('\n').trim();
    await notes.setSection(write.document, form.section, withHandOff(work, form.heading(write.name), text));
  });
  await notes.documentLog(write.document, form.writtenLine(write.name));
  return HAND_OFF_ACCEPTED;
}
