import { DESK_KEY, ownerCommandTable, rowRole, SHOWN_KINDS } from '#processes/spec-flow/api';
import type { ViewTexts } from './execution-views.ts';

export const FOLLOWED_RUN_TEXTS: ViewTexts = { shownKinds: SHOWN_KINDS, whoText: rowRole };

export const ANSWERED_RUN_TEXTS: ViewTexts = { ...FOLLOWED_RUN_TEXTS, commands: ownerCommandTable, replyKey: DESK_KEY };
