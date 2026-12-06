export const OWNER_TOLD = 'owner told: ';
export const OWNER_TOLD_DELIVERED = 'owner told delivered: ';

export type ToldWords = { actor: string; words: string; hash: string };

export type ActorInbox = {
  tell(actor: string, words: string): Promise<ToldWords>;
  waiting(actor: string): ToldWords[];
  take(actor: string): ToldWords[];
  delivered(told: ToldWords): Promise<void>;
};
