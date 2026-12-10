import { notFound } from '#engine/io';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { BACKLOG_MARKER, BOARD, type CardOwner, boardKept, boardUnread, boardUnwritten } from '../values/index.ts';
import { boardScaffoldPipeline, boardSyncPipeline, cardMovePipeline } from './board-sync.pipeline.ts';
import { placeholderNotice, writeProjectHook } from './project-hook.ts';

export async function moveCard(ports: SpecFlowPorts, owner: CardOwner, column: string, box = ' '): Promise<void> {
  await ports.locks.board(() => cardMovePipeline(ports).run({ owner, column, box }));
}

export type BoardInitOptions = { readonly hookNotice: boolean };

export type MissingParts = { readonly lines: readonly string[]; readonly refusal: string | undefined };

function doneLines(lines: readonly (string | undefined)[]): string[] {
  return lines.filter((line) => line !== undefined);
}

function scaffoldedBoard(ports: SpecFlowPorts): Promise<string> {
  return boardScaffoldPipeline(ports).run(BOARD);
}

type BoardStep = { readonly line: string | undefined; readonly refusal: string | undefined };

type KeptBoardLine = (board: string) => string | undefined;

function boardRead(ports: SpecFlowPorts): Promise<boolean> {
  return ports.documents.read(BOARD, BACKLOG_MARKER).then(
    () => true,
    () => false,
  );
}

async function missingBoard(ports: SpecFlowPorts, keptLine: KeptBoardLine): Promise<BoardStep> {
  const answer = await ports.documents.run('read', { path: BOARD });
  if (BACKLOG_MARKER.test(answer)) return { line: keptLine(answer), refusal: undefined };
  if (!notFound(answer)) return { line: undefined, refusal: boardUnread(ports.vaultName, answer) };
  const line = await scaffoldedBoard(ports);
  return (await boardRead(ports)) ? { line, refusal: undefined } : { line: undefined, refusal: boardUnwritten(ports.vaultName) };
}

function lockedMissingBoard(ports: SpecFlowPorts, keptLine: KeptBoardLine): Promise<BoardStep> {
  return ports.locks.board(() => missingBoard(ports, keptLine));
}

export async function boardInit(ports: SpecFlowPorts, options: BoardInitOptions = { hookNotice: true }): Promise<string> {
  const board = await lockedMissingBoard(ports, boardKept);
  if (board.refusal !== undefined) throw new Error(board.refusal);
  const hook = writeProjectHook(ports);
  return doneLines([board.line, hook, options.hookNotice ? placeholderNotice(ports) : undefined]).join('\n');
}

export async function boardInitMissing(ports: SpecFlowPorts): Promise<MissingParts> {
  const board = await lockedMissingBoard(ports, () => undefined);
  if (board.refusal !== undefined) return { lines: [], refusal: board.refusal };
  return { lines: doneLines([board.line, writeProjectHook(ports)]), refusal: undefined };
}

export async function boardRebuild(ports: SpecFlowPorts): Promise<string> {
  return boardSyncPipeline(ports).run(ports.place.specRoot);
}

export async function boardSync(ports: SpecFlowPorts): Promise<string> {
  return ports.locks.board(() => boardRebuild(ports));
}

export async function boardShow(ports: SpecFlowPorts): Promise<string> {
  return ports.documents.run('read', { path: BOARD });
}
