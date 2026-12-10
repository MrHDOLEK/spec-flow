import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { BOARD, type CardOwner } from '../values/index.ts';
import { boardScaffoldPipeline, boardSyncPipeline, cardMovePipeline } from './board-sync.pipeline.ts';
import { placeholderNotice, writeProjectHook } from './project-hook.ts';

export async function moveCard(ports: SpecFlowPorts, owner: CardOwner, column: string, box = ' '): Promise<void> {
  await ports.locks.board(() => cardMovePipeline(ports).run({ owner, column, box }));
}

export type BoardInitOptions = { readonly hookNotice: boolean };

export async function boardInit(ports: SpecFlowPorts, options: BoardInitOptions = { hookNotice: true }): Promise<string> {
  const board = await boardScaffoldPipeline(ports).run(BOARD);
  const hook = writeProjectHook(ports);
  return [board, hook, options.hookNotice ? placeholderNotice(ports) : undefined].filter((line) => line !== undefined).join('\n');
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
