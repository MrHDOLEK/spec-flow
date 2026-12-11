import stringWidth from 'string-width';

const WORD_GAP = ' ';
const ROW_END = '\n';
const INDENT = /^ */;
const WHOLE_COMMANDS: ReadonlySet<string> = new Set(['completion']);
const WHOLE_FLAG = '--json';

function cutAt(word: string, width: number): [string, string] {
  let head = '';
  for (const character of word) {
    if (head !== '' && stringWidth(head + character) > width) break;
    head += character;
  }
  return [head, word.slice(head.length)];
}

function wrappedText(text: string, width: number): string[] {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(WORD_GAP)) {
    const joined = row === '' ? word : `${row}${WORD_GAP}${word}`;
    if (stringWidth(joined) <= width) {
      row = joined;
      continue;
    }
    if (row !== '') rows.push(row);
    row = word;
    while (stringWidth(row) > width) {
      const [head, tail] = cutAt(row, width);
      rows.push(head);
      row = tail;
    }
  }
  return [...rows, row];
}

function screenRows(line: string, width: number): string[] {
  if (stringWidth(line) <= width) return [line];
  const indent = INDENT.exec(line)?.[0] ?? '';
  const room = width - indent.length;
  if (room <= 0) return wrappedText(line, width);
  return wrappedText(line.slice(indent.length), room).map((row) => `${indent}${row}`);
}

export function screenLines(text: string, width: number): string[] {
  return text.split(ROW_END).flatMap((line) => screenRows(line, width));
}

export function printsWhole(argv: readonly string[]): boolean {
  return WHOLE_COMMANDS.has(argv[0] ?? '') || argv.includes(WHOLE_FLAG);
}
