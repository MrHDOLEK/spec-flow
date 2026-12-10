import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { BACKLOG_MARKER, BOARD, type CardOwner, boardUnanswered } from '../values/index.ts';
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

export async function boardInit(ports: SpecFlowPorts, options: BoardInitOptions = { hookNotice: true }): Promise<string> {
  const board = await scaffoldedBoard(ports);
  const hook = writeProjectHook(ports);
  return doneLines([board, hook, options.hookNotice ? placeholderNotice(ports) : undefined]).join('\n');
}

async function boardHeld(ports: SpecFlowPorts): Promise<boolean | undefined> {
  const answer = await ports.documents.run('read', { path: BOARD });
  return answer === '' ? undefined : BACKLOG_MARKER.test(answer);
}

function boardRead(ports: SpecFlowPorts): Promise<boolean> {
  return ports.documents.read(BOARD, BACKLOG_MARKER).then(
    () => true,
    () => false,
  );
}

export async function boardInitMissing(ports: SpecFlowPorts): Promise<MissingParts> {
  const refused: MissingParts = { lines: [], refusal: boardUnanswered(ports.vaultName) };
  const held = await boardHeld(ports);
  if (held === undefined) return refused;
  const board = held ? undefined : await scaffoldedBoard(ports);
  if (board !== undefined && !(await boardRead(ports))) return refused;
  return { lines: doneLines([board, writeProjectHook(ports)]), refusal: undefined };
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
