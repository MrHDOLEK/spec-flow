import { basename } from 'node:path';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import {
  BACKLOG_MARKER,
  BOARD,
  BOARD_CARD_LINE,
  BOARD_KEPT,
  type CardOwner,
  DONE_MARKER,
  EMPTY_BOARD,
  boardCounts,
  boardScaffolded,
  ownerCard,
  placeCard,
  specFileCard,
  squeeze,
  versionOrder,
} from '../values/index.ts';
import { placeholderNotice, writeProjectHook } from './project-hook.ts';

async function boardMove(ports: SpecFlowPorts, owner: CardOwner, column: string, box: string): Promise<void> {
  const { card, linkStart } = ownerCard(owner, box);
  const board = await ports.documents.read(BOARD, BACKLOG_MARKER);
  const moved = squeeze(placeCard(board.split('\n'), linkStart, card, column));
  await ports.documents.write(BOARD, moved.join('\n'), DONE_MARKER);
}

export async function moveCard(ports: SpecFlowPorts, owner: CardOwner, column: string, box = ' '): Promise<void> {
  await ports.locks.board(() => boardMove(ports, owner, column, box));
}

async function scaffoldBoard(ports: SpecFlowPorts): Promise<string> {
  if (BOARD_CARD_LINE.test(await ports.documents.run('read', { path: BOARD }))) return BOARD_KEPT;
  await ports.documents.run('create', { path: BOARD, content: EMPTY_BOARD, overwrite: true });
  return boardScaffolded(ports.vaultName);
}

export async function boardInit(ports: SpecFlowPorts): Promise<string> {
  const board = await scaffoldBoard(ports);
  const hook = writeProjectHook(ports);
  return [board, hook, placeholderNotice(ports)].filter((line) => line !== undefined).join('\n');
}

export async function boardRebuild(ports: SpecFlowPorts): Promise<string> {
  let board = (await ports.documents.read(BOARD, BACKLOG_MARKER)).split('\n');
  for (const path of [...ports.files.specCards(ports.place.specRoot)].sort(versionOrder)) {
    const { card, linkStart, column } = specFileCard(basename(path, '.md'), ports.files.read(path) ?? '');
    board = placeCard(board, linkStart, card, column);
  }
  await ports.documents.write(BOARD, squeeze(board).join('\n'), DONE_MARKER);
  return boardCounts(await ports.documents.run('read', { path: BOARD }));
}

export async function boardSync(ports: SpecFlowPorts): Promise<string> {
  return ports.locks.board(() => boardRebuild(ports));
}

export async function boardShow(ports: SpecFlowPorts): Promise<string> {
  return ports.documents.run('read', { path: BOARD });
}
