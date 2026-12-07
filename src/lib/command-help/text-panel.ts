import stringWidth from 'string-width';
import type { Painter } from './terminal-screen.ts';

type Segment = { text: string; paint?: Painter | undefined };
export type Cell = readonly Segment[];
export type Row = readonly Cell[];

const COLUMN_GAP = '  ';
const NARROWEST_TEXT = 16;
const HANGING_INDENT = '    ';
const BORDER = { across: '─', down: '│', topLeft: '╭', topRight: '╮', bottomLeft: '╰', bottomRight: '╯' } as const;
const PANEL_FRAME_WIDTH = 4;
const TITLE_FRAME_WIDTH = 5;

type Word = { text: string; paint?: Painter | undefined };

function shown(word: Word): string {
  return word.paint ? word.paint(word.text) : word.text;
}

function piecesOf(text: string, width: number): string[] {
  const pieces: string[] = [];
  let piece = '';
  for (const character of text) {
    if (piece !== '' && stringWidth(piece + character) > width) {
      pieces.push(piece);
      piece = '';
    }
    piece += character;
  }
  return piece === '' ? pieces : [...pieces, piece];
}

function wordsOf(cell: Cell, width: number): Word[] {
  return cell.flatMap((segment) =>
    segment.text
      .split(/\s+/)
      .filter((text) => text !== '')
      .flatMap((text) => piecesOf(text, width).map((piece) => ({ text: piece, paint: segment.paint }))),
  );
}

export function wrapCell(cell: Cell, width: number): string[] {
  const lines: string[] = [];
  let line: Word[] = [];
  let used = 0;
  for (const word of wordsOf(cell, width)) {
    const size = stringWidth(word.text);
    if (line.length > 0 && used + 1 + size > width) {
      lines.push(line.map(shown).join(' '));
      line = [];
      used = 0;
    }
    used += (line.length > 0 ? 1 : 0) + size;
    line.push(word);
  }
  return line.length > 0 ? [...lines, line.map(shown).join(' ')] : lines;
}

function padded(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - stringWidth(text)));
}

function cellWidth(cell: Cell): number {
  return stringWidth(cell.map((segment) => segment.text).join(''));
}

function cellText(cell: Cell): string {
  return cell.map(shown).join('');
}

function columnWidths(rows: readonly Row[]): number[] {
  const widths: number[] = [];
  for (const row of rows) {
    row.slice(0, -1).forEach((cell, column) => {
      widths[column] = Math.max(widths[column] ?? 0, cellWidth(cell));
    });
  }
  return widths;
}

function rowLines(row: Row, widths: readonly number[], width: number): string[] {
  const leading = row
    .slice(0, -1)
    .map((cell, column) => ({ cell, width: widths[column] ?? 0 }))
    .filter((column) => column.width > 0);
  const prefix = leading.map((column) => padded(cellText(column.cell), column.width) + COLUMN_GAP).join('');
  const prefixWidth = leading.reduce((sum, column) => sum + column.width + COLUMN_GAP.length, 0);
  const text = row.at(-1) ?? [];
  if (width - prefixWidth < NARROWEST_TEXT) {
    return [prefix.trimEnd(), ...wrapCell(text, width - HANGING_INDENT.length).map((line) => HANGING_INDENT + line)];
  }
  const wrapped = wrapCell(text, width - prefixWidth);
  if (wrapped.length === 0) return [prefix.trimEnd()];
  return wrapped.map((line, index) => (index === 0 ? prefix : ' '.repeat(prefixWidth)) + line);
}

export function tableLines(rows: readonly Row[], width: number): string[] {
  const widths = columnWidths(rows);
  return rows.flatMap((row) => rowLines(row, widths, width));
}

export function panelInnerWidth(width: number): number {
  return width - PANEL_FRAME_WIDTH;
}

export function panel(title: string, lines: readonly string[], width: number, border: Painter, heading: Painter = border): string[] {
  const inner = panelInnerWidth(width);
  const top = `${border(`${BORDER.topLeft}${BORDER.across} `)}${heading(title)}${border(` ${BORDER.across.repeat(Math.max(0, width - TITLE_FRAME_WIDTH - stringWidth(title)))}${BORDER.topRight}`)}`;
  const bottom = border(`${BORDER.bottomLeft}${BORDER.across.repeat(width - 2)}${BORDER.bottomRight}`);
  const body = lines.map((line) => `${border(BORDER.down)} ${padded(line, inner)} ${border(BORDER.down)}`);
  return [top, ...body, bottom];
}
