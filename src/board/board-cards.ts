import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { BOARD, type FlowContext } from '../flow-record/flow-context.ts';
import { fieldOf } from '../flow-record/spec-file.ts';
import { specCards } from '../flow-record/spec-resolution.ts';
import { underBoardLock } from './board-lock.ts';
import { placeholderNotice, writeProjectHook } from './project-hook.ts';

export const BACKLOG_MARKER = /^## Backlog$/m;
export const DONE_MARKER = /^## Done$/m;

export const BOARD_COLUMNS = ['Backlog', 'Analyst', 'Researcher', 'Architect', 'Developer', 'QA', 'Done'] as const;

export type CardOwner = { id: string; title: string; ticketFolder: string };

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

function placeCard(lines: string[], linkStart: string, card: string, column: string): string[] {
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

async function boardMove(ctx: FlowContext, owner: CardOwner, column: string, box: string): Promise<void> {
  const card = `- [${box}] [[${owner.ticketFolder}/_index|${owner.id} · ${owner.title}]]`;
  const board = await ctx.vault.read(BOARD, BACKLOG_MARKER);
  const moved = squeeze(placeCard(board.split('\n'), `[[${owner.ticketFolder}/_index`, card, column));
  await ctx.vault.write(BOARD, moved.join('\n'), DONE_MARKER);
}

export async function moveCard(ctx: FlowContext, owner: CardOwner, column: string, box = ' '): Promise<void> {
  await underBoardLock(ctx.boardLock, () => boardMove(ctx, owner, column, box));
}

const EMPTY_BOARD =
  '---\nkanban-plugin: basic\n---\n\n' +
  BOARD_COLUMNS.map((column) => `## ${column}\n\n`).join('') +
  '%% kanban:settings\n{"kanban-plugin":"basic"}\n%%';

async function scaffoldBoard(ctx: FlowContext): Promise<string> {
  if (/^- \[/m.test(await ctx.vault.run('read', { path: BOARD }))) return 'the board has cards; left as it is';
  await ctx.vault.run('create', { path: BOARD, content: EMPTY_BOARD, overwrite: true });
  return `board scaffolded in vault ${ctx.vaultName}`;
}

export async function boardInit(ctx: FlowContext): Promise<string> {
  const board = await scaffoldBoard(ctx);
  const hook = writeProjectHook(ctx);
  return [board, hook, placeholderNotice(ctx.place.specRoot)].filter((line) => line !== undefined).join('\n');
}

function versionOrder(a: string, b: string): number {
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

export async function boardRebuild(ctx: FlowContext): Promise<string> {
  let board = (await ctx.vault.read(BOARD, BACKLOG_MARKER)).split('\n');
  for (const path of specCards(ctx.place.specRoot).sort(versionOrder)) {
    const text = readFileSync(path, 'utf8');
    const status = fieldOf(text, 'status');
    const name = basename(path, '.md');
    const done = status === 'done';
    const column = done ? 'Done' : status === 'todo' ? 'Backlog' : columnOf(fieldOf(text, 'step'));
    const card = `- [${done ? 'x' : ' '}] [[Tickets/${name}/_index|${fieldOf(text, 'id')} · ${fieldOf(text, 'title')}]]`;
    board = placeCard(board, `[[Tickets/${name}/_index`, card, column);
  }
  await ctx.vault.write(BOARD, squeeze(board).join('\n'), DONE_MARKER);
  return boardCounts(await ctx.vault.run('read', { path: BOARD }));
}

export async function boardSync(ctx: FlowContext): Promise<string> {
  return underBoardLock(ctx.boardLock, () => boardRebuild(ctx));
}

export async function boardShow(ctx: FlowContext): Promise<string> {
  return ctx.vault.run('read', { path: BOARD });
}
