import { headingBlocks, sectionOf } from '../../../lib/markdown-sections/index.ts';
import {
  answeredQuestionsPart,
  CLARIFY_SECTION,
  FRESH_SESSION_OPENING,
  FRESH_SESSION_WITHOUT_HAND_OFF,
  handOffHeading,
  latestWorkPart,
  WORK_SECTION,
} from '../values/index.ts';

const HAND_OFF_PREFIX = handOffHeading('');
const BLOCK_HEADING = /^#{2,3} /;
const QUESTION_HEADING = /^#{3,4} /;
const OPEN_ANSWER = /^\*\*Answer:\*\* —/m;
const ANY_ANSWER = /^\*\*Answer:\*\* /m;

function sectionText(noteText: string | undefined, section: string): string {
  return sectionOf(noteText ?? '', section).join('\n').trim();
}

function isHandOffBlock(block: string[]): boolean {
  return block[0]?.startsWith(HAND_OFF_PREFIX) ?? false;
}

function handOffBlock(noteText: string | undefined, name: string): string | undefined {
  const heading = handOffHeading(name);
  const block = headingBlocks(sectionText(noteText, WORK_SECTION).split('\n'), BLOCK_HEADING).find((lines) => lines[0] === heading);
  return block?.join('\n').trim();
}

function latestWorkEntry(noteText: string | undefined): string {
  const entries = headingBlocks(sectionText(noteText, WORK_SECTION).split('\n'), BLOCK_HEADING).filter((block) => !isHandOffBlock(block));
  return entries.at(-1)?.join('\n').trim() ?? '';
}

function answeredQuestions(noteText: string | undefined): string {
  return headingBlocks(sectionText(noteText, CLARIFY_SECTION).split('\n'), QUESTION_HEADING)
    .map((block) => block.join('\n').trim())
    .filter((block) => ANY_ANSWER.test(block) && !OPEN_ANSWER.test(block))
    .join('\n\n');
}

export function freshSessionPrompt(noteText: string | undefined, name: string | undefined): string {
  const handOff = name === undefined ? undefined : handOffBlock(noteText, name);
  return [
    FRESH_SESSION_OPENING,
    handOff ?? FRESH_SESSION_WITHOUT_HAND_OFF,
    latestWorkPart(latestWorkEntry(noteText) || 'none'),
    answeredQuestionsPart(answeredQuestions(noteText) || 'none'),
  ].join('\n\n');
}
