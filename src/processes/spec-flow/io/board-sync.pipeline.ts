import { basename } from 'node:path';
import { Pipeline } from '../../../lib/pipeline/index.ts';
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

type SpecCard = { readonly card: string; readonly linkStart: string; readonly column: string };

type BoardAndCards = { readonly board: readonly string[]; readonly cards: readonly SpecCard[] };

export type CardMove = { readonly owner: CardOwner; readonly column: string; readonly box: string };

type ScaffoldLayout = { readonly path: string; readonly layout: string };

type ScaffoldChoice = { readonly path: string; readonly kept: boolean };

function boardLines(ports: SpecFlowPorts): Promise<string[]> {
  return ports.documents.read(BOARD, BACKLOG_MARKER).then((board) => board.split('\n'));
}

function writtenBoard(ports: SpecFlowPorts): (lines: readonly string[]) => Promise<void> {
  return (lines) => ports.documents.write(BOARD, lines.join('\n'), DONE_MARKER);
}

function specCards(ports: SpecFlowPorts, specRoot: string): SpecCard[] {
  return [...ports.files.specCards(specRoot)].sort(versionOrder).map((path) => specFileCard(basename(path, '.md'), ports.files.read(path) ?? ''));
}

function placedCards({ board, cards }: BoardAndCards): string[] {
  return squeeze(cards.reduce((lines, { card, linkStart, column }) => placeCard(lines, linkStart, card, column), [...board]));
}

export function boardSyncPipeline(ports: SpecFlowPorts): Pipeline<string, string> {
  return Pipeline.of({
    name: 'layout read',
    apply: async (specRoot: string): Promise<BoardAndCards> => ({ board: await boardLines(ports), cards: specCards(ports, specRoot) }),
  })
    .pipe({ name: 'entries placed', apply: placedCards })
    .pipe({ name: 'layout written', apply: writtenBoard(ports) })
    .pipe({ name: 'columns counted', apply: async () => boardCounts(await ports.documents.run('read', { path: BOARD })) });
}

export function cardMovePipeline(ports: SpecFlowPorts): Pipeline<CardMove, void> {
  return Pipeline.of({
    name: 'layout read',
    apply: async ({ owner, column, box }: CardMove): Promise<BoardAndCards> => ({
      board: await boardLines(ports),
      cards: [{ ...ownerCard(owner, box), column }],
    }),
  })
    .pipe({ name: 'entry placed', apply: placedCards })
    .pipe({ name: 'layout written', apply: writtenBoard(ports) });
}

export function boardScaffoldPipeline(ports: SpecFlowPorts): Pipeline<string, string> {
  return Pipeline.of({ name: 'layout read', apply: async (path: string): Promise<ScaffoldLayout> => ({ path, layout: await ports.documents.run('read', { path }) }) })
    .pipe({ name: 'entries found', apply: ({ path, layout }: ScaffoldLayout): ScaffoldChoice => ({ path, kept: BOARD_CARD_LINE.test(layout) }) })
    .pipe({
      name: 'layout written',
      apply: async ({ path, kept }: ScaffoldChoice): Promise<string> => {
        if (kept) return BOARD_KEPT;
        await ports.documents.run('create', { path, content: EMPTY_BOARD, overwrite: true });
        return boardScaffolded(ports.vaultName);
      },
    });
}
