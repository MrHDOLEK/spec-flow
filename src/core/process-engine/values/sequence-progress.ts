export type SequenceFacts = Readonly<Record<string, string | boolean>>;

export type SequenceProgress = { readonly done: readonly string[]; readonly facts: SequenceFacts };

export type Sequences = Readonly<Record<string, SequenceProgress>>;

export type SequenceItemDone = { readonly kind: 'item-done'; readonly sequence: string; readonly item: string; readonly facts: SequenceFacts };

export type SequenceItemUndone = { readonly kind: 'item-undone'; readonly sequence: string; readonly item: string };

export type SequenceFactsRead = { readonly kind: 'facts-read'; readonly sequence: string; readonly facts: SequenceFacts };

export type SequenceEvent = SequenceItemDone | SequenceItemUndone | SequenceFactsRead;

export const NO_PROGRESS: SequenceProgress = { done: [], facts: {} };
