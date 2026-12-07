import type { ActorInbox } from '../core/process-engine/operators/index.ts';

export const TOLD_INTRO = 'Words from the owner during your work. They steer the work and answer no question; answers come only through ask_owner:';

export type TakingInbox = Pick<ActorInbox, 'take' | 'delivered'>;

export type ToldWordsTaker = () => Promise<string | undefined>;

export function toldWordsTaker(inbox: TakingInbox | undefined, owner: string): ToldWordsTaker {
  return async () => {
    if (!inbox) return undefined;
    const taken = inbox.take(owner);
    if (taken.length === 0) return undefined;
    for (const told of taken) await inbox.delivered(told);
    return [TOLD_INTRO, ...taken.map((told) => `- ${told.words}`)].join('\n');
  };
}
