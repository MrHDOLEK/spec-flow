import type { KnowledgeAnswer, KnowledgeTicket, SpecFlowPorts } from '../../processes/spec-flow/io/index.ts';
import {
  KNOWLEDGE_PAGES,
  KNOWLEDGE_REPOS,
  KNOWLEDGE_TOPICS,
  knowledgeLegalName,
  knowledgeNameFault,
  knowledgeNames,
  knowledgeRepoName,
  knowledgeStopReason,
  knowledgeTopics,
} from './knowledge-names.ts';
import { escapeRegex } from '../../lib/regex-literal/index.ts';
import { Pipeline, StageRefused } from '../../lib/pipeline/index.ts';
import { isSpecId } from '../../processes/spec-flow/values/index.ts';
import type { Documents } from '../../core/process-engine/io/index.ts';

export const VAULT_SILENT = 'the vault did not answer';

export async function knowledge(ports: SpecFlowPorts, words: string): Promise<KnowledgeAnswer> {
  return knowledgeSearch(ports.documents, words);
}

export async function knowledgeSearch(documents: Documents, words: string): Promise<KnowledgeAnswer> {
  const found = await documents.run('search', { query: words, path: KNOWLEDGE_PAGES });
  if (found === '') return { code: 2, text: VAULT_SILENT };
  if (found !== 'No matches found.') {
    return { code: found.startsWith(`${KNOWLEDGE_PAGES}/`) ? 0 : 2, text: found };
  }
  const control = await documents.run('search', { query: 'file:md', path: KNOWLEDGE_PAGES });
  if (control.startsWith(`${KNOWLEDGE_PAGES}/`)) return { code: 1, text: `no page for ${words}` };
  return { code: 2, text: VAULT_SILENT };
}

export type Fact = { key: string; value: string };

function bare(value: string): string {
  return value.replace(/^"/, '').replace(/"$/, '').replace(/^\[\[/, '').replace(/\]\]$/, '');
}

export function knowledgeFacts(content: string): Fact[] {
  const facts: Fact[] = [];
  const lines = content.split('\n');
  if (lines[0] !== '---') return facts;
  let fences = 0;
  let key = '';
  for (const line of lines) {
    if (line === '---') {
      fences += 1;
      if (fences === 2) break;
      continue;
    }
    if (/^[A-Za-z_]+:/.test(line)) {
      key = line.replace(/:.*/, '');
      const value = line.replace(/^[^:]*: */, '');
      if (value !== '' && value !== '[]') facts.push({ key, value: bare(value) });
      continue;
    }
    if (/^ *- /.test(line)) facts.push({ key, value: bare(line.replace(/^ *- */, '')) });
  }
  return facts;
}

export function knowledgeValues(facts: Fact[], key: string): string[] {
  return facts.filter((fact) => fact.key === key).map((fact) => fact.value);
}

export const NOTE_MISSING = 'missing';

export async function knowledgeRead(documents: Documents, path: string): Promise<string | typeof NOTE_MISSING | undefined> {
  let content: string;
  try {
    content = await documents.read(path, /\S/);
  } catch {
    return undefined;
  }
  if (content.startsWith('Error: ') && content.includes('not found')) return NOTE_MISSING;
  if (content.startsWith('Error: ')) return undefined;
  return content;
}

async function knowledgeRefusal(ports: SpecFlowPorts, source: string, facts: Fact[], ticket: KnowledgeTicket | undefined): Promise<string> {
  const id = knowledgeValues(facts, 'id').join('\n');
  if (!isSpecId(id)) return `the id '${id}' is no ticket id`;
  const lines = source.split('\n');
  if (!lines.includes(`id: ${id}`)) return `the frontmatter needs the plain line id: ${id}`;
  if (ticket?.id && id !== ticket.id) return `the id '${id}' is not this ticket's, ${ticket.id}`;
  for (const field of ['title', 'date', 'topics']) {
    if (knowledgeValues(facts, field).join('') === '') return `the frontmatter has no ${field}`;
  }
  for (const section of ['What was done', 'Decisions', 'Open']) {
    if (!lines.includes(`## ${section}`)) return `the page has no ## ${section}`;
  }
  const link = ticket?.ticketFolder ? `[[${ticket.ticketFolder}/_index|` : `[[Tickets/${id}-`;
  const last = lines.filter((line) => /\S/.test(line)).at(-1) ?? '';
  if (!last.includes(link)) return `the last line has no link ${link}`;
  const known = await knowledgeTopics(ports);
  for (const name of knowledgeValues(facts, 'topics')) {
    const fault = knowledgeNameFault(name, known);
    if (fault) return `topic: ${fault}`;
  }
  return '';
}

function withRepo(source: string, repoName: string): string {
  let fences = 0;
  const out: string[] = [];
  for (const line of source.split('\n')) {
    if (line === '---') fences += 1;
    if (fences === 1 && line.startsWith('repo:')) continue;
    out.push(line);
    if (fences === 1 && line.startsWith('title:')) out.push(`repo: "[[${repoName}]]"`);
  }
  return out.join('\n');
}

async function knowledgeCreate(ports: SpecFlowPorts, path: string, content: string): Promise<boolean> {
  const created = await ports.documents.run('create', { path, content });
  if (created === `Created: ${path}` || created === '') return true;
  if (created.startsWith('Created: ')) {
    await ports.documents.run('delete', { path: created.slice('Created: '.length) });
    return false;
  }
  return true;
}

async function knowledgeCreatePage(
  ports: SpecFlowPorts,
  source: string,
  page: string,
  id: string,
  repoName: string,
): Promise<string | undefined> {
  if (!(await knowledgeCreate(ports, page, withRepo(source, repoName)))) return undefined;
  try {
    return await ports.documents.read(page, new RegExp(`^id: ${escapeRegex(id)}$`, 'm'));
  } catch {
    return undefined;
  }
}

async function knowledgeNotePresent(ports: SpecFlowPorts, folder: string, name: string, tag: string): Promise<boolean> {
  const notePath = `${folder}/${name}.md`;
  const content = await knowledgeRead(ports.documents, notePath);
  if (content !== NOTE_MISSING) return content !== undefined;
  if (!(await knowledgeCreate(ports, notePath, tag))) return false;
  try {
    await ports.documents.read(notePath, new RegExp(`^${escapeRegex(tag)}$`, 'm'));
    return true;
  } catch {
    return false;
  }
}

async function knowledgeAddNotes(
  ports: SpecFlowPorts,
  folder: string,
  tag: string,
  names: string[],
  said: string[],
): Promise<boolean> {
  const known = await knowledgeNames(ports.documents, folder);
  for (const name of names) {
    if (!name || known.includes(name) || !knowledgeLegalName(name)) continue;
    const fault = knowledgeNameFault(name, known);
    if (fault) {
      said.push(`no note added: ${fault}`);
      continue;
    }
    if (!(await knowledgeNotePresent(ports, folder, name, tag))) {
      said.push(`note not written: ${folder}/${name}.md did not read back, and the page stands`);
      return false;
    }
  }
  return true;
}

type NamedRepository = { readonly source: string; readonly ticket: KnowledgeTicket | undefined; readonly repoName: string };

type CheckedPage = NamedRepository & { readonly sourceText: string; readonly id: string };

const WRITE_STAGE = {
  repositoryNamed: 'repository named',
  stopChecked: 'stop checked',
  pageChecked: 'page checked',
  pageWritten: 'page written',
  namesAdded: 'names added',
} as const;

function pageNotWritten(stage: (typeof WRITE_STAGE)[keyof typeof WRITE_STAGE], text: string): StageRefused {
  return new StageRefused(stage, text);
}

function knowledgeWritePipeline(ports: SpecFlowPorts): Pipeline<{ source: string; ticket: KnowledgeTicket | undefined }, KnowledgeAnswer> {
  return Pipeline.of({
    name: WRITE_STAGE.repositoryNamed,
    apply: async (input: { source: string; ticket: KnowledgeTicket | undefined }): Promise<NamedRepository> => {
      const repoName = await knowledgeRepoName(ports.history, ports.place.repo);
      if (repoName === undefined) {
        throw pageNotWritten(WRITE_STAGE.repositoryNamed, `page not written: ${ports.place.repo} is no git repository. To clear it, run git init there`);
      }
      return { ...input, repoName };
    },
  })
    .pipe({
      name: WRITE_STAGE.stopChecked,
      apply: async (named: NamedRepository): Promise<NamedRepository> => {
        const stopReason = await knowledgeStopReason(ports, named.repoName, named.ticket?.id);
        if (stopReason) throw pageNotWritten(WRITE_STAGE.stopChecked, `page not written: ${stopReason}`);
        return named;
      },
    })
    .pipe({
      name: WRITE_STAGE.pageChecked,
      apply: async (named: NamedRepository): Promise<CheckedPage> => {
        const sourceText = named.source.replace(/\n+$/, '');
        const facts = knowledgeFacts(sourceText);
        const refusal = await knowledgeRefusal(ports, sourceText, facts, named.ticket);
        if (refusal) throw pageNotWritten(WRITE_STAGE.pageChecked, `page refused: ${refusal}`);
        return { ...named, sourceText, id: knowledgeValues(facts, 'id').join('\n') };
      },
    })
    .pipe({
      name: WRITE_STAGE.pageWritten,
      apply: async (checked: CheckedPage): Promise<Fact[]> => {
        const page = `${KNOWLEDGE_PAGES}/${checked.id}.md`;
        let content = await knowledgeRead(ports.documents, page);
        if (content === NOTE_MISSING) {
          content = await knowledgeCreatePage(ports, checked.sourceText, page, checked.id, checked.repoName);
          if (content === undefined) throw pageNotWritten(WRITE_STAGE.pageWritten, `page not written: ${page} did not read back`);
        } else if (content === undefined) {
          throw pageNotWritten(WRITE_STAGE.pageWritten, `page not written: no content from ${page}: the vault is silent, or the page is empty`);
        }
        return knowledgeFacts(content);
      },
    })
    .pipe({
      name: WRITE_STAGE.namesAdded,
      apply: async (facts: Fact[]): Promise<KnowledgeAnswer> => {
        const said: string[] = [];
        const written =
          (await knowledgeAddNotes(ports, KNOWLEDGE_TOPICS, '#topic', knowledgeValues(facts, 'topics'), said)) &&
          (await knowledgeAddNotes(ports, KNOWLEDGE_REPOS, '#repo', knowledgeValues(facts, 'repo'), said));
        return { code: written ? 0 : 1, text: said.join('\n') };
      },
    });
}

export async function knowledgeWrite(ports: SpecFlowPorts, source: string, ticket: KnowledgeTicket | undefined): Promise<KnowledgeAnswer> {
  try {
    return await knowledgeWritePipeline(ports).run({ source, ticket });
  } catch (error) {
    if (error instanceof StageRefused) return { code: 1, text: error.reason };
    throw error;
  }
}
