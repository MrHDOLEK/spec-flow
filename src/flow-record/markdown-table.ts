import { readFileSync, writeFileSync } from 'node:fs';
import stringWidth from 'string-width';

type Alignment = 'none' | 'left' | 'right' | 'center';

type Table = { indent: string; header: string[]; alignments: Alignment[]; rows: string[][] };

const FENCE = /^\s*(```|~~~)/;
const DELIMITER_CELL = /^:?-+:?$/;
const UNESCAPED_PIPE = /(?<!\\)\|/;
const UNESCAPED_PIPES = /(?<!\\)\|/g;
const MINIMUM_WIDTH = 3;

function cellsOf(line: string): string[] {
  let inner = line.trim();
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) inner = inner.slice(0, -1);
  return inner.split(UNESCAPED_PIPE).map((cell) => cell.trim());
}

function alignmentOf(cell: string): Alignment {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  if (left && right) return 'center';
  if (left) return 'left';
  if (right) return 'right';
  return 'none';
}

function delimiterAlignments(line: string): Alignment[] | undefined {
  if (!line.includes('-')) return undefined;
  const cells = cellsOf(line);
  return cells.every((cell) => DELIMITER_CELL.test(cell)) ? cells.map(alignmentOf) : undefined;
}

function padded(text: string, width: number, alignment: Alignment): string {
  const space = width - stringWidth(text);
  if (alignment === 'right') return ' '.repeat(space) + text;
  if (alignment === 'center') {
    const before = Math.floor(space / 2);
    return ' '.repeat(before) + text + ' '.repeat(space - before);
  }
  return text + ' '.repeat(space);
}

function delimiterCell(width: number, alignment: Alignment): string {
  if (alignment === 'center') return `:${'-'.repeat(width - 2)}:`;
  if (alignment === 'left') return `:${'-'.repeat(width - 1)}`;
  if (alignment === 'right') return `${'-'.repeat(width - 1)}:`;
  return '-'.repeat(width);
}

function rowLine(indent: string, cells: string[]): string {
  return `${indent}| ${cells.join(' | ')} |`;
}

function formatTable(table: Table): string[] {
  const columns = Math.max(table.header.length, ...table.rows.map((row) => row.length));
  const filled = (cells: string[]) => Array.from({ length: columns }, (_, index) => cells[index] ?? '');
  const header = filled(table.header);
  const rows = table.rows.map(filled);
  const widths = header.map((_, index) =>
    Math.max(MINIMUM_WIDTH, ...[header, ...rows].map((cells) => stringWidth(cells[index] ?? ''))),
  );
  const alignment = (index: number) => table.alignments[index] ?? 'none';
  const line = (cells: string[]) =>
    rowLine(
      table.indent,
      cells.map((cell, index) => padded(cell, widths[index] ?? MINIMUM_WIDTH, alignment(index))),
    );
  const delimiter = rowLine(
    table.indent,
    widths.map((width, index) => delimiterCell(width, alignment(index))),
  );
  return [line(header), delimiter, ...rows.map(line)];
}

function escapedCell(text: string): string {
  return text.replace(UNESCAPED_PIPES, '\\|');
}

export function markdownTable(header: string[], rows: string[][]): string {
  return formatTable({
    indent: '',
    header: header.map(escapedCell),
    alignments: [],
    rows: rows.map((row) => row.map(escapedCell)),
  }).join('\n');
}

function isRowLine(line: string, indent: string): boolean {
  return line.startsWith(indent) && line.trim() !== '' && UNESCAPED_PIPE.test(line);
}

type AlignedDocument = { text: string; tables: number };

function alignedDocument(markdown: string, touched?: ReadonlySet<number>): AlignedDocument {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let tables = 0;
  let fence: string | undefined;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    const fenceMark = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      if (fenceMark === fence) fence = undefined;
      out.push(line);
      continue;
    }
    if (fenceMark !== undefined) {
      fence = fenceMark;
      out.push(line);
      continue;
    }
    const alignments = delimiterAlignments(lines[index + 1] ?? '');
    const header = UNESCAPED_PIPE.test(line) ? cellsOf(line) : [];
    if (alignments === undefined || header.length !== alignments.length) {
      out.push(line);
      continue;
    }
    const indent = /^\s*/.exec(line)?.[0] ?? '';
    const rows: string[][] = [];
    let next = index + 2;
    while (next < lines.length && isRowLine(lines[next] ?? '', indent)) {
      rows.push(cellsOf(lines[next] ?? ''));
      next++;
    }
    const original = lines.slice(index, next);
    const changed = touched === undefined || original.some((_, offset) => touched.has(index + offset));
    const formatted = changed ? formatTable({ indent, header, alignments, rows }) : original;
    if (formatted.join('\n') !== original.join('\n')) tables++;
    out.push(...formatted);
    index = next - 1;
  }
  return { text: out.join('\n'), tables };
}

export function alignTables(markdown: string, touched?: ReadonlySet<number>): string {
  return alignedDocument(markdown, touched).text;
}

export function alignFileTables(path: string): number {
  const before = readFileSync(path, 'utf8');
  const { text, tables } = alignedDocument(before);
  if (tables > 0) writeFileSync(path, text);
  return tables;
}
