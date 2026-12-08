import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type DocumentCommands, notFound, withoutTrailingNewlines } from '../../core/process-engine/io/index.ts';
import { Pipeline } from '../../lib/pipeline/index.ts';
import type { TransferFiles } from './transfer-files.port.ts';

export const TRANSFER_FOLDERS = ['Tickets', 'Knowledge', 'Boards'] as const;
export const STAGING_FOLDER = 'Imports';

export class TransferRefused extends Error {}

export type ImportResult = { written: string[]; replacedTickets: string[]; replacedPages: string[]; removed: string[] };

function vaultFiles(listing: string, folder: string): string[] {
  return listing
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${folder}/`) && line.endsWith('.md'));
}

async function filesIn(vault: DocumentCommands, folder: string): Promise<string[]> {
  return vaultFiles(await vault.run('files', { folder }), folder);
}

async function contentOf(vault: DocumentCommands, path: string): Promise<string | undefined> {
  const answer = await vault.run('read', { path });
  if (notFound(answer)) return undefined;
  if (answer.startsWith('Error: ')) throw new TransferRefused(`${path}: the vault answered '${answer}'`);
  return answer;
}

type ExportedNote = { readonly path: string; readonly content: string };

function exportPipeline(vault: DocumentCommands, files: TransferFiles): Pipeline<string, string[]> {
  return Pipeline.of({
    name: 'target checked',
    apply: (target: string): string => {
      const taken = TRANSFER_FOLDERS.filter((folder) => files.filesUnder(join(target, folder)).length > 0);
      if (taken.length > 0) throw new TransferRefused(`${target} already holds ${taken.join(', ')}: export into an empty folder`);
      return target;
    },
  })
    .pipe({
      name: 'notes read',
      apply: async (target: string): Promise<{ readonly target: string; readonly notes: readonly ExportedNote[] }> => {
        const notes: ExportedNote[] = [];
        for (const folder of TRANSFER_FOLDERS) {
          for (const path of await filesIn(vault, folder)) {
            const content = await contentOf(vault, path);
            if (content !== undefined) notes.push({ path, content: withoutTrailingNewlines(content) });
          }
        }
        return { target, notes };
      },
    })
    .pipe({
      name: 'files written',
      apply: ({ target, notes }): string[] =>
        notes.map(({ path, content }) => {
          files.replaceFile(join(target, path), content ? `${content}\n` : '');
          return path;
        }),
    });
}

export async function exportNotes(vault: DocumentCommands, files: TransferFiles, target: string): Promise<string[]> {
  return exportPipeline(vault, files).run(target);
}

function sourceNotes(files: TransferFiles, source: string): Map<string, string> {
  const notes = new Map<string, string>();
  for (const folder of TRANSFER_FOLDERS) {
    for (const file of files.filesUnder(join(source, folder))) {
      if (file.endsWith('.md')) notes.set(relative(source, file), withoutTrailingNewlines(readFileSync(file, 'utf8')));
    }
  }
  return notes;
}

function ticketOf(path: string): string | undefined {
  const parts = path.split('/');
  return parts[0] === 'Tickets' && parts.length > 2 ? `Tickets/${parts[1]}` : undefined;
}

type ImportPlan = { tickets: Map<string, string[]>; changedPages: string[]; notes: Map<string, string> };

async function importPlan(vault: DocumentCommands, files: TransferFiles, source: string): Promise<ImportPlan> {
  if (!existsSync(source)) throw new TransferRefused(`${source} does not exist`);
  const notes = sourceNotes(files, source);
  if (notes.size === 0) throw new TransferRefused(`${source} holds no note under ${TRANSFER_FOLDERS.join(', ')}`);
  const tickets = new Map<string, string[]>();
  const changedPages: string[] = [];
  for (const [path, content] of notes) {
    const ticket = ticketOf(path);
    if (ticket !== undefined) {
      if (!tickets.has(ticket)) tickets.set(ticket, await filesIn(vault, ticket));
      continue;
    }
    const existing = await contentOf(vault, path);
    if (existing !== undefined && withoutTrailingNewlines(existing) !== content) changedPages.push(path);
  }
  for (const [ticket, paths] of tickets) if (paths.length === 0) tickets.delete(ticket);
  return { tickets, changedPages, notes };
}

async function writeNote(vault: DocumentCommands, path: string, content: string, stopped: string): Promise<void> {
  const answer = await vault.run('create', { path, content, overwrite: true });
  if (answer.startsWith('Error: ')) throw new TransferRefused(`${path}: the vault answered '${answer}', so ${stopped}`);
  const doubled = /^Created: (.+)$/m.exec(answer)?.[1];
  if (doubled !== undefined && doubled !== path) {
    await vault.run('delete', { path: doubled });
    throw new TransferRefused(`${path}: the vault wrote ${doubled} instead, so ${stopped}`);
  }
  const back = await contentOf(vault, path);
  if (back === undefined || withoutTrailingNewlines(back) !== content) {
    throw new TransferRefused(`${path}: the note did not read back as imported, so ${stopped}`);
  }
}

async function deleteNotes(vault: DocumentCommands, paths: string[]): Promise<void> {
  for (const path of paths) await vault.run('delete', { path });
}

async function staged(vault: DocumentCommands, notes: Map<string, string>): Promise<string[]> {
  const folder = `${STAGING_FOLDER}/${Date.now().toString(36)}`;
  const written: string[] = [];
  try {
    for (const [path, content] of notes) {
      const at = `${folder}/${path}`;
      await writeNote(vault, at, content, 'the import stopped and nothing replaced');
      written.push(at);
    }
  } catch (error) {
    await deleteNotes(vault, written);
    throw error;
  }
  return written;
}

type ImportRequest = { readonly source: string; readonly force: boolean };

type CheckedPlan = ImportPlan & { readonly conflicts: readonly string[] };

function importPipeline(vault: DocumentCommands, files: TransferFiles): Pipeline<ImportRequest, ImportResult> {
  return Pipeline.of({
    name: 'plan read',
    apply: async (request: ImportRequest): Promise<ImportRequest & { readonly plan: ImportPlan }> => ({
      ...request,
      plan: await importPlan(vault, files, request.source),
    }),
  })
    .pipe({
      name: 'conflicts checked',
      apply: ({ plan, force }): CheckedPlan => {
        const conflicts = [...plan.tickets.keys(), ...plan.changedPages];
        if (conflicts.length > 0 && !force) {
          throw new TransferRefused(`${conflicts.map((path) => `${path} exists`).join(', ')}: nothing imported. --force replaces them`);
        }
        return { ...plan, conflicts };
      },
    })
    .pipe({
      name: 'notes staged',
      apply: async (plan: CheckedPlan) => ({ plan, ready: plan.conflicts.length > 0 ? await staged(vault, plan.notes) : [] }),
    })
    .pipe({
      name: 'tickets cleared',
      apply: async ({ plan, ready }) => {
        const removed: string[] = [];
        for (const paths of plan.tickets.values()) {
          for (const path of paths.filter((file) => !plan.notes.has(file))) {
            await vault.run('delete', { path });
            removed.push(path);
          }
        }
        return { plan, ready, removed };
      },
    })
    .pipe({
      name: 'notes written',
      apply: async ({ plan, ready, removed }): Promise<ImportResult> => {
        const written: string[] = [];
        for (const [path, content] of plan.notes) {
          await writeNote(vault, path, content, `the import stopped after ${written.length} notes`);
          written.push(path);
        }
        await deleteNotes(vault, ready);
        return { written, replacedTickets: [...plan.tickets.keys()], replacedPages: plan.changedPages, removed };
      },
    });
}

export async function importNotes(vault: DocumentCommands, files: TransferFiles, source: string, force: boolean): Promise<ImportResult> {
  return importPipeline(vault, files).run({ source, force });
}
