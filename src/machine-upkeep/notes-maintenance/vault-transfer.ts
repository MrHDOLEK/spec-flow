import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { DocumentCommands } from '../../core/process-engine/io/index.ts';
import { filesUnder, replaceFile } from '../../adapters/notes-folder/index.ts';
import { notFound } from '../../adapters/note-write-lock/index.ts';
import { withoutTrailingNewlines } from '../../adapters/note-write-lock/index.ts';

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

export async function exportNotes(vault: DocumentCommands, target: string): Promise<string[]> {
  const taken = TRANSFER_FOLDERS.filter((folder) => filesUnder(join(target, folder)).length > 0);
  if (taken.length > 0) throw new TransferRefused(`${target} already holds ${taken.join(', ')}: export into an empty folder`);
  const written: string[] = [];
  for (const folder of TRANSFER_FOLDERS) {
    for (const path of await filesIn(vault, folder)) {
      const content = await contentOf(vault, path);
      if (content === undefined) continue;
      const kept = withoutTrailingNewlines(content);
      replaceFile(join(target, path), kept ? `${kept}\n` : '');
      written.push(path);
    }
  }
  return written;
}

function sourceNotes(source: string): Map<string, string> {
  const notes = new Map<string, string>();
  for (const folder of TRANSFER_FOLDERS) {
    for (const file of filesUnder(join(source, folder))) {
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

async function importPlan(vault: DocumentCommands, source: string): Promise<ImportPlan> {
  if (!existsSync(source)) throw new TransferRefused(`${source} does not exist`);
  const notes = sourceNotes(source);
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
  for (const [ticket, files] of tickets) if (files.length === 0) tickets.delete(ticket);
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

export async function importNotes(vault: DocumentCommands, source: string, force: boolean): Promise<ImportResult> {
  const plan = await importPlan(vault, source);
  const conflicts = [...plan.tickets.keys(), ...plan.changedPages];
  if (conflicts.length > 0 && !force) {
    throw new TransferRefused(`${conflicts.map((path) => `${path} exists`).join(', ')}: nothing imported. --force replaces them`);
  }
  const ready = conflicts.length > 0 ? await staged(vault, plan.notes) : [];
  const removed: string[] = [];
  for (const files of plan.tickets.values()) {
    for (const path of files.filter((file) => !plan.notes.has(file))) {
      await vault.run('delete', { path });
      removed.push(path);
    }
  }
  const written: string[] = [];
  for (const [path, content] of plan.notes) {
    await writeNote(vault, path, content, `the import stopped after ${written.length} notes`);
    written.push(path);
  }
  await deleteNotes(vault, ready);
  return { written, replacedTickets: [...plan.tickets.keys()], replacedPages: plan.changedPages, removed };
}
