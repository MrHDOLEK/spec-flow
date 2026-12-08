import { notFound } from '../../../core/process-engine/io/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import {
  ACTORS,
  AUTO_ANSWER_MARK,
  type CriticLevel,
  FlowFailure,
  LEFT_AUTO_TEXT,
  LOG_MARKER,
  NOTE_ACTOR_LINE,
  autoAnswerLine,
  blankBodyRefusal,
  datedLine,
  finished as finishedNote,
  headingMarker,
  notePath,
  openedNoteText,
} from '../values/index.ts';
import { setSection as textWithSection } from '../../../lib/markdown-sections/index.ts';

const OPENED_LINE = 'opened';

export function lockedNote<T>(ports: SpecFlowPorts, note: string, work: () => Promise<T>): Promise<T> {
  return ports.locks.note(note, work);
}

export async function openNote(
  ports: SpecFlowPorts,
  spec: { id: string; ticketFolder: string },
  actor: string,
  critic: CriticLevel,
  title: string,
  recorder: LineRecorder = async () => {},
): Promise<void> {
  const path = notePath(spec.ticketFolder, actor);
  if (NOTE_ACTOR_LINE.test(await ports.documents.run('read', { path }))) return;
  const opened = `- ${ports.clock.now()} — ${OPENED_LINE}`;
  await recorder(opened);
  await ports.documents.run('create', { path, content: openedNoteText(spec, actor, critic, title, opened) });
}

export async function setSection(ports: SpecFlowPorts, note: string, section: string, body: string | undefined): Promise<void> {
  if (body === undefined || !/\S/.test(body)) throw new FlowFailure(blankBodyRefusal(note, section));
  const fixed = ports.noteRules.fixedSection(section, body);
  const marker = headingMarker(section);
  await lockedNote(ports, note, async () => {
    const edit = textWithSection(await ports.documents.read(note, marker), section, fixed);
    ports.noteRules.refuseFaultySection(section, fixed, ports.noteRules.keptLines(section, edit.replaced.join('\n')));
    await ports.documents.write(note, edit.text, marker);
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

const LEFT_AUTO = datedLine(LEFT_AUTO_TEXT);

export async function autoAnswers(ports: SpecFlowPorts, spec: { ticketFolder: string }): Promise<string> {
  const found: string[] = [];
  for (const actor of ACTORS) {
    const path = notePath(spec.ticketFolder, actor);
    if (!(await noteExists(ports, path))) continue;
    const lines = (await ports.documents.read(path, LOG_MARKER)).split('\n');
    const lastLeaving = lines.findLastIndex((line) => LEFT_AUTO.test(line));
    for (const line of lines.slice(lastLeaving + 1)) {
      if (line.includes(AUTO_ANSWER_MARK)) found.push(autoAnswerLine(actor, line));
    }
  }
  return found.join('\n');
}
