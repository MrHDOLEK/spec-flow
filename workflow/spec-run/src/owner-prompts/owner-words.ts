import { type Language, type OwnerLanguageLine, ownerLineMarker } from '../flow-contracts/owner-language.ts';

export type WordsCheck = { kind: 'line'; line: string } | { kind: 'refused'; message: string };

export type QuestionBlock = { id: string; start: number; answerLine: number; text: string };

const ESCAPE_PAIR = /\\[nt]/;
const LINE_BREAKS = /[\r\n]+/g;
const OPEN_ANSWER = /^\*\*Answer:\*\* —\s*$/;
const ANY_ANSWER = /^\*\*Answer:\*\*/;
const LEADING_MARKS = /^(?:#{1,6}\s+|-\s+|\*\*)*/;

export function checkWords(words: string): WordsCheck {
  if (ESCAPE_PAIR.test(words)) {
    return {
      kind: 'refused',
      message: 'A backslash before n or t becomes a line break or a tab in the vault. Type it again without that pair.',
    };
  }
  const line = words.replace(LINE_BREAKS, ' ').replace(/\s+/g, ' ').trim();
  if (line === '') return { kind: 'refused', message: 'An answer needs words. Type it again.' };
  return { kind: 'line', line };
}

export function answerLine(key: string, words: string, date: string): string {
  return `**Answer:** ${key}. "${words.replaceAll('"', "'")}" (owner, ${date})`;
}

export function assumedAnswerLine(key: string, date: string): string {
  return `**Answer:** assumed — auto, ${date}: ${key}`;
}

function firstToken(line: string): string {
  return (line.replace(LEADING_MARKS, '').split(/\s+/)[0] ?? '').replace(/[*:.,—)]+$/, '');
}

export function questionBlocks(clarify: string): QuestionBlock[] {
  const lines = clarify.split('\n');
  const blocks: QuestionBlock[] = [];
  let start = -1;
  let id = '';
  lines.forEach((line, index) => {
    if (ANY_ANSWER.test(line)) {
      if (start >= 0 && OPEN_ANSWER.test(line)) {
        blocks.push({ id, start, answerLine: index, text: lines.slice(start, index).join('\n').trim() });
      }
      start = -1;
      return;
    }
    const token = firstToken(line);
    if (start < 0 && token !== '' && /[0-9]/.test(token)) {
      start = index;
      id = token;
    }
  });
  return blocks;
}

export function ownerLanguageLine(block: QuestionBlock, language: Language): OwnerLanguageLine | undefined {
  const mark = ownerLineMarker(language);
  for (const line of block.text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(mark)) continue;
    const text = trimmed.slice(mark.length).trim();
    if (text !== '') return { language, text };
  }
  return undefined;
}

export function openQuestion(clarify: string, id: string): QuestionBlock | undefined {
  return questionBlocks(clarify).find((block) => block.id === id);
}

export function writeAnswers(clarify: string, answers: { id: string; line: string }[]): string {
  const lines = clarify.split('\n');
  for (const answer of answers) {
    const block = openQuestion(lines.join('\n'), answer.id);
    if (block) lines[block.answerLine] = answer.line;
  }
  return lines.join('\n');
}
