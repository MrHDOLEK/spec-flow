import type { WordsInbox } from './words-inbox.ts';

export type TakingInbox = Pick<WordsInbox, 'take' | 'delivered'>;

export type ToldWordsTaker = () => Promise<string | undefined>;

export function toldWordsTaker(inbox: TakingInbox | undefined, asker: string, intro: string): ToldWordsTaker {
  return async () => {
    if (!inbox) return undefined;
    const taken = inbox.take(asker);
    if (taken.length === 0) return undefined;
    for (const told of taken) await inbox.delivered(told);
    return [intro, ...taken.map((told) => `- ${told.words}`)].join('\n');
  };
}
