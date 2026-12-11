import { BOARD } from './board-lock.ts';
import { fieldOf } from './spec-file-text.ts';

export const BACKLOG_MARKER = /^## Backlog$/m;
export const DONE_MARKER = /^## Done$/m;
export const BOARD_CARD_LINE = /^- \[/m;

export const BOARD_COLUMNS = ['Backlog', 'Analyst', 'Researcher', 'Architect', 'Developer', 'QA', 'Done'] as const;

export type CardOwner = { id: string; title: string; ticketFolder: string };

export const EMPTY_BOARD =
  '---\nkanban-plugin: basic\n---\n\n' +
  BOARD_COLUMNS.map((column) => `## ${column}\n\n`).join('') +
  '%% kanban:settings\n{"kanban-plugin":"basic"}\n%%';

export const BOARD_KEPT = 'the board has cards; left as it is';

const BOARD_KEPT_WITHOUT_CARDS = 'the board has no cards yet; left as it is';

export function boardKept(board: string): string {
  return BOARD_CARD_LINE.test(board) ? BOARD_KEPT : BOARD_KEPT_WITHOUT_CARDS;
}

export function boardScaffolded(vaultName: string): string {
  return `board scaffolded in vault ${vaultName}`;
}

const BOARD_AGAIN = 'check the vault and run the same command again; if the file is empty, move it away and run spec-run board init';

const BOARD_HEADING = /^## /m;

export function boardUnread(vaultName: string, answer: string): string {
  if (answer === '') return `vault ${vaultName} gave no answer for ${BOARD}: ${BOARD_AGAIN}`;
  if (BOARD_HEADING.test(answer)) return `${BOARD} in vault ${vaultName} has no ## Backlog: add the column and run the same command again, or move the file away and run spec-run board init`;
  return `vault ${vaultName} answered "${answer.split('\n')[0]}" for ${BOARD}: ${BOARD_AGAIN}`;
}

export function boardUnwritten(vaultName: string): string {
  return `vault ${vaultName} does not show the new board ${BOARD}: ${BOARD_AGAIN}`;
}

export function squeeze(lines: string[]): string[] {
  const out: string[] = [];
  let blank = false;
  lines.forEach((line, index) => {
    if (line === '') {
      blank = true;
      return;
    }
    if (index > 0 && (blank || line.startsWith('## '))) out.push('');
    blank = false;
    out.push(line);
  });
  return out;
}

export function placeCard(lines: string[], linkStart: string, card: string, column: string): string[] {
  const heading = `## ${column}`;
  return lines
    .filter((line) => !line.includes(linkStart))
    .flatMap((line) => (line === heading ? [line, '', card] : [line]));
}

export function columnOf(step: string): string {
  const columns: Record<string, string> = {
    analyst: 'Analyst',
    researcher: 'Researcher',
    architect: 'Architect',
    developer: 'Developer',
    qa: 'QA',
    done: 'Done',
  };
  return columns[step] ?? 'Backlog';
}

export function ownerCard(owner: CardOwner, box: string): { card: string; linkStart: string } {
  return {
    card: `- [${box}] [[${owner.ticketFolder}/_index|${owner.id} · ${owner.title}]]`,
    linkStart: `[[${owner.ticketFolder}/_index`,
  };
}

export function specFileCard(name: string, text: string): { card: string; linkStart: string; column: string } {
  const status = fieldOf(text, 'status');
  const done = status === 'done';
  const column = done ? 'Done' : status === 'todo' ? 'Backlog' : columnOf(fieldOf(text, 'step'));
  return {
    card: `- [${done ? 'x' : ' '}] [[Tickets/${name}/_index|${fieldOf(text, 'id')} · ${fieldOf(text, 'title')}]]`,
    linkStart: `[[Tickets/${name}/_index`,
    column,
  };
}

export function versionOrder(a: string, b: string): number {
  const chunks = (text: string): string[] => text.match(/\d+|\D+/g) ?? [];
  const left = chunks(a);
  const right = chunks(b);
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const x = left[index] ?? '';
    const y = right[index] ?? '';
    if (x === y) continue;
    if (/^\d/.test(x) && /^\d/.test(y)) return Number(x) - Number(y) || x.length - y.length;
    return x < y ? -1 : 1;
  }
  return left.length - right.length;
}

export function boardCounts(board: string): string {
  const counts = new Map<string, number>();
  let column = '';
  for (const line of board.split('\n')) {
    if (line.startsWith('## ')) column = line.slice(3).split(' ')[0] ?? '';
    if (line.startsWith('- [')) counts.set(column, (counts.get(column) ?? 0) + 1);
  }
  return `${[...counts].map(([name, count]) => `${name} ${count} · `).join('')}`;
}
