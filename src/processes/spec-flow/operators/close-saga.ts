import { CheckedSequence, type CheckedItem } from '../../../core/process-engine/operators/index.ts';
import type { SequenceFacts } from '../../../core/process-engine/values/index.ts';
import { CLOSE_FACT, CLOSE_ITEM, CLOSE_SEQUENCE, type CloseItem, SPEC_NOT_CLOSED } from '../values/index.ts';

export type CloseWork = {
  readonly opensPullRequest: boolean;
  closeTurn(): Promise<string>;
  closeSpec(closedLine: string): Promise<void>;
  specClosed(): Promise<boolean>;
  moveCardDone(): Promise<void>;
  deleteSummary(): Promise<void>;
  postmortem(): Promise<void>;
  postmortemEnded(): Promise<boolean>;
  commitSpec(): Promise<void>;
  pullRequest(): Promise<void>;
  closeWorktree(): Promise<void>;
};

export const CLOSE_STEP_ITEMS = {
  close: [CLOSE_ITEM.closeTurn, CLOSE_ITEM.summaryDeleted],
  postmortem: [CLOSE_ITEM.cardDone, CLOSE_ITEM.worktreeClosed],
} as const;

const NOT_YET = async (): Promise<boolean> => false;
const READ_BACK_PASSES = async (): Promise<string | undefined> => undefined;

function plainItem(name: CloseItem, act: () => Promise<void>, check: () => Promise<boolean> = NOT_YET): CheckedItem {
  return {
    name,
    check,
    async act(facts) {
      await act();
      return facts;
    },
    readBack: READ_BACK_PASSES,
  };
}

function closedLineOf(facts: SequenceFacts): string {
  const line = facts[CLOSE_FACT.closedLine];
  return typeof line === 'string' ? line : '';
}

type AttachedItems = (items: readonly CheckedItem[]) => readonly CheckedItem[];

const NOTHING_ATTACHED: AttachedItems = (items) => items;

export function closeSaga(work: CloseWork, attached: AttachedItems = NOTHING_ATTACHED): CheckedSequence {
  const items: CheckedItem[] = [
    {
      name: CLOSE_ITEM.closeTurn,
      check: () => work.specClosed(),
      act: async (facts) => ({ ...facts, [CLOSE_FACT.closedLine]: await work.closeTurn() }),
      readBack: READ_BACK_PASSES,
    },
    {
      name: CLOSE_ITEM.specClosed,
      check: () => work.specClosed(),
      async act(facts) {
        await work.closeSpec(closedLineOf(facts));
        return facts;
      },
      readBack: async () => ((await work.specClosed()) ? undefined : SPEC_NOT_CLOSED),
    },
    plainItem(CLOSE_ITEM.cardDone, () => work.moveCardDone()),
    plainItem(CLOSE_ITEM.summaryDeleted, () => work.deleteSummary()),
    plainItem(CLOSE_ITEM.postmortemTurn, () => work.postmortem(), () => work.postmortemEnded()),
    plainItem(CLOSE_ITEM.specCommitted, () => work.commitSpec()),
    plainItem(CLOSE_ITEM.pullRequest, () => work.pullRequest(), async () => !work.opensPullRequest),
    plainItem(CLOSE_ITEM.worktreeClosed, () => work.closeWorktree()),
  ];
  return new CheckedSequence(CLOSE_SEQUENCE, attached(items), CLOSE_ITEM.specCommitted);
}
