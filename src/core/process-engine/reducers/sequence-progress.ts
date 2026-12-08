import { NO_PROGRESS, type SequenceEvent, type SequenceProgress, type Sequences } from '../values/index.ts';

function progressAfter(progress: SequenceProgress, event: SequenceEvent): SequenceProgress {
  if (event.kind === 'facts-read') return { ...progress, facts: { ...progress.facts, ...event.facts } };
  const others = progress.done.filter((item) => item !== event.item);
  if (event.kind === 'item-undone') return { ...progress, done: others };
  return { done: [...others, event.item], facts: { ...progress.facts, ...event.facts } };
}

export function sequencesAfter(sequences: Sequences | undefined, event: SequenceEvent): Sequences {
  const before = sequences?.[event.sequence] ?? NO_PROGRESS;
  return { ...sequences, [event.sequence]: progressAfter(before, event) };
}
