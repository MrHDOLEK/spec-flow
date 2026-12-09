import { type Actor, ACTORS } from './actor-names.ts';

export const LOG_SECTION = 'Log';
export const CONSTRAINTS_WRITER = 'researcher';
export const REFUSED_LEAD = 'refused: ';

export function refusedText(reason: string): string {
  return `${REFUSED_LEAD}${reason}`;
}

export const NOTE_SECTIONS = ['Work', 'Clarify', 'Critique', 'Feedback'] as const;
export const SUMMARY_SECTIONS = ['Why', 'What', 'How', 'Decisions'] as const;

export const SUMMARY_OWNERS: Record<(typeof SUMMARY_SECTIONS)[number], Actor> = {
  Why: 'analyst',
  What: 'analyst',
  How: 'architect',
  Decisions: 'architect',
};

export const ACTOR_SUMMARY_SECTIONS: Record<Actor, readonly string[]> = {
  analyst: ['Why', 'What'],
  researcher: ['What'],
  architect: ['How', 'Decisions'],
  developer: [],
  qa: [],
};

const ESCAPE_PAIR = /\\[nt]/;
const ESCAPE_PAIRS = /\\[nt]/g;
const HEADING_LINE = /^## \S/m;

export function plainBody(text: string): string {
  return text.replace(ESCAPE_PAIRS, ' ');
}

export function plainLine(text: string): string {
  return plainBody(text).replace(/\s+/g, ' ').trim();
}

export function escapeRefusal(text: string): string | undefined {
  return ESCAPE_PAIR.test(text)
    ? 'refused: a literal backslash before n or t, because the vault turns that pair into a line break or a tab'
    : undefined;
}

export function specNewRefusal(request: { title: string; brief?: string | undefined; work?: string | undefined }): string | undefined {
  if (request.title.includes('\n')) return 'refused: the title is one line of words';
  for (const text of [request.brief, request.work]) {
    const refusal = text === undefined ? undefined : textRefusal(text, 'body');
    if (refusal) return refusal;
  }
  return undefined;
}

export function textRefusal(text: string, kind: 'body' | 'line'): string | undefined {
  const escaped = escapeRefusal(text);
  if (escaped) return escaped;
  if (kind === 'line' && /[\r\n]/.test(text)) return 'refused: a line is one line, with no line break';
  if (kind === 'line' && !/\S/.test(text)) return 'refused: an empty line';
  if (kind === 'body' && HEADING_LINE.test(text)) {
    return 'refused: a line that is exactly ## <name> inside a body, because it ends the section';
  }
  return undefined;
}

export function sectionRefusal(actor: string, section: string): string | undefined {
  if (!(NOTE_SECTIONS as readonly string[]).includes(section)) {
    return `refused: the section ${section} is not one of ${NOTE_SECTIONS.join(', ')}`;
  }
  if (actor === 'qa' && section === 'Critique') return "refused: qa's note has no Critique";
  if (!(ACTORS as readonly string[]).includes(actor)) return `refused: ${actor} has no note`;
  return undefined;
}

export function summaryRefusal(actor: string | undefined, section: string): string | undefined {
  if (actor === undefined) {
    return (SUMMARY_SECTIONS as readonly string[]).includes(section)
      ? undefined
      : `refused: the summary section ${section} is not one of ${SUMMARY_SECTIONS.join(', ')}; Where it stands is the run's`;
  }
  const owned = (ACTOR_SUMMARY_SECTIONS as Record<string, readonly string[]>)[actor] ?? [];
  return owned.includes(section)
    ? undefined
    : `refused: ${actor} does not own the summary section ${section}${owned.length ? `; it owns ${owned.join(', ')}` : ''}`;
}

export function vaultPageRefusal(path: string): string | undefined {
  const parts = path.split('/');
  if (!(path.startsWith('Tickets/') || path.startsWith('Knowledge/'))) {
    return 'refused: a page read reaches only Tickets/ and Knowledge/';
  }
  if (parts.some((part) => part === '..' || part === '.' || part === '')) return 'refused: a page path holds no . or .. part';
  return undefined;
}
