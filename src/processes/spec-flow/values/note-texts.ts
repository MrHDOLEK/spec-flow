import { escapeRegex } from '../../../lib/regex-literal/index.ts';
import type { Actor } from './actor-names.ts';
import { FlowFailure } from './flow-failure.ts';
import { ACTORS } from './actor-names.ts';
import { isActor } from './note-format.ts';

const NOTE_FILES: Record<Actor, string> = {
  analyst: '01-analyst',
  researcher: '02-researcher',
  architect: '03-architect',
  developer: '04-developer',
  qa: '05-qa',
};

export const LOG_MARKER = /^## Log$/m;

export const NOTE_ACTOR_LINE = /^actor: /m;

export type CriticLevel = 'hard' | 'balanced' | 'none';

export const AUTO_ANSWER_MARK = '**Answer:** assumed — auto';

export const LEFT_AUTO_TEXT = 'leaving auto: ';

export function headingMarker(section: string): RegExp {
  return new RegExp(`^## ${escapeRegex(section)}$`, 'm');
}

export function notePath(ticketFolder: string, actor: string): string {
  if (!ticketFolder) {
    throw new FlowFailure(`no ticket folder: TDIR is empty, so no note path for ${actor} (resolve_spec first)`);
  }
  if (!isActor(actor)) throw new FlowFailure(`no note for ${actor}: the notes are ${ACTORS.join(', ')}`);
  return `${ticketFolder}/${NOTE_FILES[actor]}.md`;
}

export function openedNoteText(spec: { id: string }, actor: string, critic: CriticLevel, title: string, opened: string): string {
  const critique = critic === 'none' ? '' : '## Critique\n\n';
  return (
    `---\nticket: ${spec.id}\nactor: ${actor}\ncritic: ${critic}\n---\n` +
    `\`#spec/${spec.id}\` · \`#actor/${actor}\`\n\n# ${title}\n\n## Work\n\n## Clarify\n\n` +
    `${critique}## Feedback\n\n## Log\n\n${opened}`
  );
}

export function blankBodyRefusal(note: string, section: string): string {
  return `body for ${note} › ${section} is missing or blank: nothing written`;
}

export function autoAnswerLine(actor: string, line: string): string {
  return `${actor}: ${line}`;
}
