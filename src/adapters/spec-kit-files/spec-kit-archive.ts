import type { ActionPorts, PostAction, PostActionFactory } from '../../core/process-engine/io/index.ts';
import { notFound } from '../../core/process-engine/io/index.ts';
import type { ActionFacts, ActionReport } from '../../core/process-engine/values/index.ts';
import type { Redactor } from '../../lib/secret-redaction/index.ts';
import { archiveLink, archivedPath, archivePagePath, archivePageText, isMarkdownFile, withinDepth } from './spec-kit-layout.ts';

type ArchiveParts = { readonly key: string; readonly folder: string; readonly place: string; readonly redactor: Redactor };

async function committedFiles(ports: ActionPorts, top: string, branch: string, path: string, folder: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await ports.history.filesAt(top, branch, path)) {
    if (isMarkdownFile(entry)) found.push(entry);
    else if (withinDepth(entry, folder)) found.push(...(await committedFiles(ports, top, branch, entry, folder)));
  }
  return found.sort();
}

function chosenPlace(input: ActionFacts, fallback: string): string {
  const named = input.options.to;
  const value = typeof named === 'string' ? input.facts[named] : undefined;
  return typeof value === 'string' && value !== '' ? value : fallback;
}

async function archived(ports: ActionPorts, parts: ArchiveParts, input: ActionFacts): Promise<ActionReport> {
  const { place } = input;
  if (place.branch === undefined) return { kind: 'skipped', reason: 'no branch holds the close commit' };
  const files = await committedFiles(ports, place.workingFolder, place.branch, parts.folder, parts.folder);
  if (files.length === 0) return { kind: 'skipped', reason: `the close commit holds no Markdown file under ${parts.folder}` };
  const to = chosenPlace(input, parts.place);
  const written: string[] = [];
  for (const file of files) {
    const text = (await ports.history.fileAt(place.workingFolder, place.branch, file)) ?? '';
    const target = archivedPath(to, place.subjectKey, parts.folder, file);
    await ports.documents.run('create', { path: target, content: parts.redactor.redact(text), overwrite: true });
    if (notFound(await ports.documents.run('read', { path: target }))) return { kind: 'failed', reason: `${target} did not read back` };
    written.push(target);
  }
  const page = archivePagePath(to, place.subjectKey);
  await ports.documents.run('create', { path: page, content: parts.redactor.redact(archivePageText(place.subjectKey, written)), overwrite: true });
  await ports.documents.run('append', { path: place.indexDocument, content: parts.redactor.redact(archiveLink(page)) });
  return { kind: 'done', line: parts.redactor.redact(`${written.length} files archived to ${to}/${place.subjectKey}`), paths: [...written, page] };
}

export function specKitArchive(parts: ArchiveParts): PostActionFactory {
  return (ports: ActionPorts): PostAction => ({
    key: parts.key,
    after: (input) => archived(ports, parts, input),
    describe: () => ({ title: parts.key, lines: [`copies the Markdown files of ${parts.folder} from the close commit into ${parts.place}, linked from the index`], parts: [] }),
  });
}
