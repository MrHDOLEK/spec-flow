import type { ActorRole } from '../flow-contracts/actor-server.ts';
import { CRITIC_RESTARTED, HAND_OFF_MISSING, HAND_OFF_WRITTEN, type HandOffNotes, handOffHeading } from '../flow-contracts/context-hand-off.ts';
import type { DecisionKind } from '../flow-contracts/decision-kinds.ts';
import type { AskedQuestion } from '../flow-contracts/owner-questions.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { sectionBody } from '../flow-record/note-format.ts';
import type { ContextLimitEnd } from './hand-off-guard.ts';

export const HAND_OFF_QUESTION_ID = 'context-hand-off';
const HAND_OFF_KIND: DecisionKind = 'context-hand-off';
const HAND_OFF_PREFIX = handOffHeading('');
const BLOCK_HEADING = /^#{2,3} /;
const QUESTION_HEADING = /^#{3,4} /;
const HIGH_HEADING = /^#{1,3} /m;
const OPEN_ANSWER = /^\*\*Answer:\*\* —/m;
const ANY_ANSWER = /^\*\*Answer:\*\* /m;

export type { HandOffNotes } from '../flow-contracts/context-hand-off.ts';

export type HandOffWrite = { actor: string; name: string; text: string };

export type HandOffQuestion = AskedQuestion & { text: string; kind: DecisionKind };

export function handOffName(step: { role: ActorRole; owner: string }): string | undefined {
  return step.role === 'critic' ? undefined : step.owner;
}

export function handOffWrittenLine(name: string): string {
  return `${HAND_OFF_WRITTEN}: ${name}`;
}

export function handOffMissingLine(name: string): string {
  return `${HAND_OFF_MISSING}: ${name}`;
}

export function contextLimitLine(end: ContextLimitEnd): string | undefined {
  if (end.kind === 'critic-restart') return CRITIC_RESTARTED;
  if (end.kind === 'hand-off' && !end.written) return handOffMissingLine(end.name);
  return undefined;
}

function handOffRefusal(text: string): string | undefined {
  if (text.trim() === '') return 'refused: the hand-off is empty.';
  if (HIGH_HEADING.test(text)) return 'refused: a hand-off holds no heading of level 1 to 3. Use #### for its parts.';
  return undefined;
}

function blocks(lines: string[], heading: RegExp): string[][] {
  const found: string[][] = [[]];
  for (const line of lines) {
    if (heading.test(line)) found.push([line]);
    else found.at(-1)?.push(line);
  }
  return found.filter((block) => block.join('\n').trim() !== '');
}

function isHandOffBlock(block: string[]): boolean {
  return block[0]?.startsWith(HAND_OFF_PREFIX) ?? false;
}

function withHandOff(work: string, name: string, text: string): string {
  const heading = handOffHeading(name);
  const block = [heading, '', text];
  const kept = blocks(work.split('\n'), BLOCK_HEADING).map((lines) => (lines[0] === heading ? block : lines));
  if (!kept.some((lines) => lines[0] === heading)) kept.push(block);
  return kept.map((lines) => lines.join('\n').trim()).join('\n\n');
}

export async function writeHandOff(notes: HandOffNotes, redactor: Redactor, write: HandOffWrite): Promise<string> {
  const text = redactor.redact(write.text).trim();
  const refusal = handOffRefusal(text);
  if (refusal) return refusal;
  await notes.locked(write.actor, async () => {
    const work = sectionBody(await notes.noteText(write.actor), 'Work');
    await notes.setSection(write.actor, 'Work', withHandOff(work, write.name, text));
  });
  await notes.noteLog(write.actor, handOffWrittenLine(write.name));
  return 'ok';
}

function handOffBlock(noteText: string | undefined, name: string): string | undefined {
  const heading = handOffHeading(name);
  const block = blocks(sectionBody(noteText, 'Work').split('\n'), BLOCK_HEADING).find((lines) => lines[0] === heading);
  return block?.join('\n').trim();
}

function latestWorkEntry(noteText: string | undefined): string {
  const entries = blocks(sectionBody(noteText, 'Work').split('\n'), BLOCK_HEADING).filter((block) => !isHandOffBlock(block));
  return entries.at(-1)?.join('\n').trim() ?? '';
}

function answeredQuestions(noteText: string | undefined): string {
  return blocks(sectionBody(noteText, 'Clarify').split('\n'), QUESTION_HEADING)
    .map((block) => block.join('\n').trim())
    .filter((block) => ANY_ANSWER.test(block) && !OPEN_ANSWER.test(block))
    .join('\n\n');
}

export function freshSessionPrompt(noteText: string | undefined, name: string | undefined): string {
  const handOff = name === undefined ? undefined : handOffBlock(noteText, name);
  return [
    'A fresh session after the context limit. Go on with your step from these parts of your note. Read more of it with note_read only where they are not enough.',
    handOff ?? 'No hand-off was written. Go on from the latest entry of your ## Work.',
    `The latest entry of your ## Work:\n\n${latestWorkEntry(noteText) || 'none'}`,
    `The answered questions of your ## Clarify:\n\n${answeredQuestions(noteText) || 'none'}`,
  ].join('\n\n');
}

export function handOffQuestion(name: string, written: boolean): HandOffQuestion {
  const reached = written
    ? `${name} reached the context limit and wrote its hand-off.`
    : `${name} reached the context limit and wrote no hand-off.`;
  return {
    id: HAND_OFF_QUESTION_ID,
    kind: HAND_OFF_KIND,
    text: `${reached} Start a fresh session, or go on in the same session?`,
    options: [
      { key: 'fresh', label: written ? 'a fresh session from the hand-off' : 'a fresh session from the latest entry of the note' },
      { key: 'go-on', label: 'go on in the same session, up to 95 % of the window' },
    ],
    recommended: 'fresh',
  };
}
