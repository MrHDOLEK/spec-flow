import type { SequenceFacts } from '../../../core/process-engine/values/index.ts';
import type { Actor } from './actor-names.ts';

export const SPEC_STEPS = 'spec';

export const LOOP_BRANCH = { work: 'work', critique: 'critique', clarify: 'clarify', feedback: 'feedback' } as const;

type LoopBranch = (typeof LOOP_BRANCH)[keyof typeof LOOP_BRANCH];

export function loopBranchName(actor: Actor, branch: LoopBranch): string {
  return `${actor}-${branch}`;
}

export const STEP_RUNNER = { actors: 'actors', critics: 'critics' } as const;

export const OWNER_QUESTIONS = 'owner-questions';

export const CARD_MOVE = 'card-move';

export const DEVELOPER_ROUND = { lead: 'developer-lead', branch: 'developer-slice', join: 'developer-join', until: 'developer-condition' } as const;

export const CLOSE_HOST_STEPS = { close: 'close', postmortem: 'postmortem' } as const;

export const SPEC_KIT = { source: 'spec-kit', archive: 'spec-kit-archive', folder: '.specify', archivePlace: 'Knowledge/Spec Kit' } as const;

export const ARCHIVE_FACT = { chosen: 'archiveChosen', place: 'archivePlace' } as const;

export const ARCHIVE_QUESTION = {
  id: 'archive',
  text: 'The work place holds a Spec Kit folder. Copy its Markdown files of the close commit into the knowledge place, linked from the ticket index?',
  options: [
    { key: 'yes', label: 'archive the Spec Kit files into the knowledge place' },
    { key: 'no', label: 'skip the archive; the folder stays in the repository' },
  ],
  recommended: 'no',
};

export const ARCHIVE_YES = 'yes';

export function archiveDecisionLine(chosen: boolean, place: string, today: string): string {
  return chosen ? `archive: yes, to ${place}, ${today}` : `archive: no, ${today}`;
}

export function archiveSkippedLine(reason: string, today: string): string {
  return `archive: nothing archived, ${reason}, ${today}`;
}

export function chosenArchivePlace(facts: SequenceFacts): string {
  const place = facts[ARCHIVE_FACT.place];
  return typeof place === 'string' && place !== '' ? place : SPEC_KIT.archivePlace;
}

const ROOTED_PLACE = /^(?:[\\/]|[A-Za-z]:)/;
const PLACE_SEGMENT_BREAK = /[\\/]/;
const PARENT_SEGMENT = '..';

export function archivePlaceRefusal(place: string): string | undefined {
  if (ROOTED_PLACE.test(place)) return `the archive place ${place} is absolute: name a folder from the top of the notes`;
  if (place.split(PLACE_SEGMENT_BREAK).includes(PARENT_SEGMENT)) return `the archive place ${place} holds a .. segment: name a folder inside the notes`;
  return undefined;
}
