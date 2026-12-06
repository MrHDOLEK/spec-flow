import { basename, dirname } from 'node:path';
import type { FlowContext } from '../flow-record/flow-context.ts';
import { gitCommonDir } from '../flow-record/repo-place.ts';
import { isSpecId } from '../spec-id/spec-id-form.ts';

export const KNOWLEDGE_PAGES = 'Knowledge/Tickets';
export const KNOWLEDGE_TOPICS = 'Knowledge/Topics';
export const KNOWLEDGE_REPOS = 'Knowledge/Repos';
export const KNOWLEDGE_LEGAL_NAME = /^[A-Za-z0-9]([A-Za-z0-9 +._-]*[A-Za-z0-9+])?$/;

export async function knowledgeNames(ctx: FlowContext, folder: string): Promise<string[]> {
  const listed = await ctx.vault.run('files', { folder: 'Knowledge' });
  const prefix = `${folder}/`;
  return listed
    .split('\n')
    .filter((line) => line.startsWith(prefix) && line.endsWith('.md'))
    .map((line) => line.slice(prefix.length, -'.md'.length));
}

export async function knowledgeTopics(ctx: FlowContext): Promise<string[]> {
  return knowledgeNames(ctx, KNOWLEDGE_TOPICS);
}

export function knowledgeLegalName(name: string): boolean {
  return KNOWLEDGE_LEGAL_NAME.test(name);
}

export function knowledgeNameFault(name: string, known: string[]): string {
  if (!knowledgeLegalName(name)) return `the name '${name}' is illegal`;
  const other = known.find((entry) => entry.toLowerCase() === name.toLowerCase() && entry !== name);
  return other === undefined ? '' : `'${name}' is another case of '${other}'`;
}

export function knowledgeRepoName(repo: string): string | undefined {
  const common = gitCommonDir(repo);
  return common === undefined ? undefined : basename(dirname(common));
}

export async function knowledgeStopReason(ctx: FlowContext, repoName: string, ticketId: string | undefined): Promise<string> {
  if (ticketId && !isSpecId(ticketId)) {
    return `the ticket id ${ticketId} cannot name a page. To clear it, set the hook's ID prefix to 2 to 5 capital letters and open the spec under the new ID`;
  }
  const fault = knowledgeNameFault(repoName, await knowledgeNames(ctx, KNOWLEDGE_REPOS));
  if (!fault) return '';
  if (knowledgeLegalName(repoName)) {
    return `repository: ${fault}. To clear it, rename that note in ${KNOWLEDGE_REPOS} to the folder's name by hand in Obsidian, never with obs rename, because that opens a window and hangs the command line`;
  }
  return `repository: ${fault}. To clear it, rename the repository's local folder`;
}

export async function knowledgeOpenRefusal(ctx: FlowContext, ticketId: string | undefined): Promise<string> {
  const repoName = knowledgeRepoName(ctx.place.repo);
  return repoName === undefined ? '' : knowledgeStopReason(ctx, repoName, ticketId);
}
