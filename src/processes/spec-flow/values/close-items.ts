export const CLOSE_SEQUENCE = 'close';

export const CLOSE_ITEM = {
  closeTurn: 'close-turn',
  specClosed: 'spec-closed',
  cardDone: 'card-done',
  summaryDeleted: 'summary-deleted',
  postmortemTurn: 'postmortem-turn',
  specCommitted: 'spec-committed',
  pullRequest: 'pull-request',
  worktreeClosed: 'worktree-closed',
} as const;

export type CloseItem = (typeof CLOSE_ITEM)[keyof typeof CLOSE_ITEM];

export const CLOSE_FACT = { closedLine: 'closedLine' } as const;

export const SPEC_NOT_CLOSED = 'the spec does not read status done after the close';
