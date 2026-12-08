import { dirname } from 'node:path';
import { notFound, withNoteLock } from '../adapters/note-write-lock/index.ts';
import type { LineRecorder } from '../core/process-engine/storage/index.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { FlowFailure } from '../processes/spec-flow/values/index.ts';
import { fixedSection, keptLines, refuseFaultySection } from './note-lint.ts';
import { ACTORS, type Actor, datedLine, finished as finishedNote, isActor } from './note-format.ts';
import { escapeRegex } from '../lib/regex-literal/index.ts';

const NOTE_FILES: Record<Actor, string> = {
  analyst: '01-analyst',
  researcher: '02-researcher',
  architect: '03-architect',
  developer: '04-developer',
  qa: '05-qa',
};

export const LOG_MARKER = /^## Log$/m;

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

export type CriticLevel = 'hard' | 'balanced' | 'none';

export function lockedNote<T>(ports: SpecFlowPorts, note: string, work: () => Promise<T>): Promise<T> {
  return withNoteLock({ folder: dirname(ports.boardLock.path), vault: ports.vaultName }, note, work);
}

const OPENED_LINE = 'opened';

export async function openNote(
  ports: SpecFlowPorts,
  spec: { id: string; ticketFolder: string },
  actor: string,
  critic: CriticLevel,
  title: string,
  recorder: LineRecorder = async () => {},
): Promise<void> {
  const path = notePath(spec.ticketFolder, actor);
  if (/^actor: /m.test(await ports.documents.run('read', { path }))) return;
  const critique = critic === 'none' ? '' : '## Critique\n\n';
  const opened = `- ${ports.clock.now()} — ${OPENED_LINE}`;
  const content =
    `---\nticket: ${spec.id}\nactor: ${actor}\ncritic: ${critic}\n---\n` +
    `\`#spec/${spec.id}\` · \`#actor/${actor}\`\n\n# ${title}\n\n## Work\n\n## Clarify\n\n` +
    `${critique}## Feedback\n\n## Log\n\n${opened}`;
  await recorder(opened);
  await ports.documents.run('create', { path, content });
}

export async function setSection(ports: SpecFlowPorts, note: string, section: string, body: string | undefined): Promise<void> {
  if (body === undefined || !/\S/.test(body)) {
    throw new FlowFailure(`body for ${note} › ${section} is missing or blank: nothing written`);
  }
  const fixed = fixedSection(section, body);
  const marker = headingMarker(section);
  await lockedNote(ports, note, async () => {
    const current = await ports.documents.read(note, marker);
    const heading = `## ${section}`;
    const out: string[] = [];
    const old: string[] = [];
    let skip = false;
    for (const line of current.split('\n')) {
      if (line === heading) {
        out.push(line, '', ...fixed, '');
        skip = true;
        continue;
      }
      if (line.startsWith('## ')) skip = false;
      if (skip) old.push(line);
      else out.push(line);
    }
    refuseFaultySection(section, fixed, keptLines(section, old.join('\n')));
    await ports.documents.write(note, out.join('\n'), marker);
  });
}

export async function sectionLine(ports: SpecFlowPorts, note: string, section: string, text: string): Promise<string> {
  return lockedNote(ports, note, () => sectionLineLocked(ports, note, section, text));
}

async function sectionLineLocked(ports: SpecFlowPorts, note: string, section: string, text: string): Promise<string> {
  const marker = headingMarker(section);
  const current = await ports.documents.read(note, marker);
  const heading = `## ${section}`;
  const line = `- ${ports.clock.now()} — ${text.trimEnd()}`;
  const out: string[] = [];
  let inside = false;
  let items = 0;
  let blanks = 0;
  const add = (): void => {
    if (!items) out.push('');
    out.push(line);
  };
  for (const existing of current.split('\n')) {
    if (existing === heading) {
      out.push(existing);
      inside = true;
      items = 0;
      blanks = 0;
      continue;
    }
    if (inside && existing.startsWith('## ')) {
      add();
      out.push('', existing);
      inside = false;
      continue;
    }
    if (inside && existing === '') {
      blanks += 1;
      continue;
    }
    if (inside) {
      for (; blanks > 0; blanks -= 1) out.push('');
      out.push(existing);
      items += 1;
      continue;
    }
    out.push(existing);
  }
  if (inside) add();
  await ports.documents.write(note, out.join('\n'), marker);
  return line;
}

export async function noteLog(ports: SpecFlowPorts, note: string, text: string, recorder: LineRecorder = async () => {}): Promise<string> {
  return lockedNote(ports, note, async () => {
    await ports.documents.read(note, LOG_MARKER);
    const line = `- ${ports.clock.now()} — ${text.trimEnd()}`;
    await recorder(line);
    await ports.documents.run('append', { path: note, content: line });
    return line;
  });
}

export async function finished(ports: SpecFlowPorts, spec: { ticketFolder: string }, actor: string): Promise<boolean> {
  try {
    return finishedNote(await ports.documents.read(notePath(spec.ticketFolder, actor), LOG_MARKER));
  } catch {
    return false;
  }
}

export async function noteExists(ports: SpecFlowPorts, path: string): Promise<boolean> {
  return !notFound(await ports.documents.run('read', { path }));
}

const LEFT_AUTO = datedLine('leaving auto: ');

export async function autoAnswers(ports: SpecFlowPorts, spec: { ticketFolder: string }): Promise<string> {
  const found: string[] = [];
  for (const actor of ACTORS) {
    const path = notePath(spec.ticketFolder, actor);
    if (!(await noteExists(ports, path))) continue;
    const lines = (await ports.documents.read(path, LOG_MARKER)).split('\n');
    const lastLeaving = lines.findLastIndex((line) => LEFT_AUTO.test(line));
    for (const line of lines.slice(lastLeaving + 1)) {
      if (line.includes('**Answer:** assumed — auto')) found.push(`${actor}: ${line}`);
    }
  }
  return found.join('\n');
}
