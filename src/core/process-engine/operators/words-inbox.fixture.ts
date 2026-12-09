import type { ToldWords } from '../values/index.ts';
import type { TakingInbox } from './told-words.ts';
import type { WordsInbox } from './words-inbox.ts';

export function inboxOf(words: Record<string, string[]>): WordsInbox & TakingInbox & { deliveredHashes: string[] } {
  const waiting = new Map<string, ToldWords[]>(
    Object.entries(words).map(([asker, list]) => [asker, list.map((text, index) => ({ asker, words: text, hash: `h${index + 1}` }))]),
  );
  const deliveredHashes: string[] = [];
  return {
    deliveredHashes,
    tell: async (asker, text) => {
      const waitingCount = waiting.get(asker)?.length ?? 0;
      const told = { asker, words: text, hash: `h${waitingCount + 1}` };
      waiting.set(asker, [...(waiting.get(asker) ?? []), told]);
      return told;
    },
    waiting: (asker) => waiting.get(asker) ?? [],
    take: (asker) => {
      const taken = waiting.get(asker) ?? [];
      waiting.set(asker, []);
      return taken;
    },
    delivered: async (told) => {
      deliveredHashes.push(told.hash);
      waiting.set(
        told.asker,
        (waiting.get(told.asker) ?? []).filter((entry) => entry.hash !== told.hash),
      );
    },
  };
}
