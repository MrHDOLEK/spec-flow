import type { ToldWords } from '../values/index.ts';

export type WordsInbox = {
  tell(asker: string, words: string): Promise<ToldWords>;
  waiting(asker: string): ToldWords[];
  take(asker: string): ToldWords[];
  delivered(told: ToldWords): Promise<void>;
};
