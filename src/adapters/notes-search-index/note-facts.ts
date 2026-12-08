export type NoteKind = 'note' | 'summary' | 'index' | 'postmortem' | 'ticket-file' | 'knowledge' | 'board' | 'other';

export type NoteFacts = { kind: NoteKind; ticket: string | null; actor: string | null };

export type NoteLink = { toName: string; kind: 'wikilink' | 'topic' | 'related' };

const TICKET_ID = /^([A-Z][A-Z0-9]*-[0-9]+)/;
const ACTOR_FILE = /^0[1-5]-([a-z]+)\.md$/;
const TICKET_FILES: Record<string, NoteKind> = { 'summary.md': 'summary', '_index.md': 'index', 'postmortem.md': 'postmortem' };
const WIKILINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const LISTED_FACTS: Record<string, NoteLink['kind']> = { topics: 'topic', related: 'related' };

export function noteFacts(path: string): NoteFacts {
  const [top, folder, file, ...deeper] = path.split('/');
  if (top === 'Tickets' && folder !== undefined && file !== undefined && deeper.length === 0) {
    const ticket = TICKET_ID.exec(folder)?.[1] ?? null;
    const actor = ACTOR_FILE.exec(file)?.[1] ?? null;
    if (actor) return { kind: 'note', ticket, actor };
    return { kind: TICKET_FILES[file] ?? 'ticket-file', ticket, actor: null };
  }
  if (top === 'Knowledge') return { kind: 'knowledge', ticket: null, actor: null };
  if (top === 'Boards') return { kind: 'board', ticket: null, actor: null };
  return { kind: 'other', ticket: null, actor: null };
}

function bare(value: string): string {
  return value.trim().replace(/^"|"$/g, '').replace(/^\[\[|\]\]$/g, '').trim();
}

function frontMatterLinks(body: string): NoteLink[] {
  const lines = body.split('\n');
  if (lines[0] !== '---') return [];
  const links: NoteLink[] = [];
  let kind: NoteLink['kind'] | undefined;
  for (const line of lines.slice(1)) {
    if (line === '---') break;
    const key = /^([A-Za-z_]+):(.*)$/.exec(line);
    if (key) {
      kind = LISTED_FACTS[key[1] ?? ''];
      const inline = (key[2] ?? '').trim();
      if (kind && inline.startsWith('[') && !inline.startsWith('[[')) {
        for (const value of inline.slice(1, -1).split(',')) if (bare(value)) links.push({ toName: bare(value), kind });
      } else if (kind && inline) {
        links.push({ toName: bare(inline), kind });
      }
      continue;
    }
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (kind && item && bare(item[1] ?? '')) links.push({ toName: bare(item[1] ?? ''), kind });
  }
  return links;
}

export function noteLinks(body: string): NoteLink[] {
  const wikilinks = [...body.matchAll(WIKILINK)].map((match) => ({ toName: (match[1] ?? '').trim(), kind: 'wikilink' as const }));
  return [...frontMatterLinks(body), ...wikilinks];
}
