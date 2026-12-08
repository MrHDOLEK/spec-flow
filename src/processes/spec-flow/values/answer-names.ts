import type { Actor } from './actor-names.ts';

export const AUTONOMY = { auto: 'auto', noauto: 'noauto', untilArchitect: 'auto-until-architect' } as const;

export const AGENTS_ANSWER_UNTIL: Actor = 'architect';

export const REQUEST_KIND = { question: 'question', stop: 'stop' } as const;

export const OWNER_ONLY_KINDS = ['permission', 'loop-limit', 'agents-over-5', 'reopened', 'final-review', 'leaving-auto', 'words'] as const;

export const LISTED_STOP = 'public-push';
