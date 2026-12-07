import type { ToldWords } from '../values/index.ts';

export type ActorInbox = {
  tell(actor: string, words: string): Promise<ToldWords>;
  waiting(actor: string): ToldWords[];
  take(actor: string): ToldWords[];
  delivered(told: ToldWords): Promise<void>;
};
