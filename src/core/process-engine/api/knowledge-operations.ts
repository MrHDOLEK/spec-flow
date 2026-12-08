import { z } from 'zod';
import { errorText } from '../../../lib/error-text/index.ts';
import type { ContextSource } from '../io/index.ts';
import type { FoundText, KnowledgeTexts } from '../values/index.ts';
import type { AgentOperation } from './agent-operations.ts';

const PAGE_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

const WORDS = { words: z.string().describe('the words to search the knowledge pages for') };
const PAGE = { page: z.string().describe('the name of one knowledge page') };

const ENGINE_KNOWLEDGE_TEXTS: KnowledgeTexts = {
  found: { reads: 'excerpts', text: (hits) => hits.map((hit) => `${hit.name}: ${hit.excerpt}`).join('\n') },
  noMatch: () => 'no knowledge page matches',
  noTopics: 'no knowledge topics',
  failed: (reason) => `no knowledge answer: ${reason}`,
};

async function answered(work: () => Promise<string>, texts: KnowledgeTexts): Promise<string> {
  try {
    return await work();
  } catch (error) {
    return texts.failed(errorText(error));
  }
}

async function foundText(source: ContextSource, words: string, found: FoundText): Promise<string | undefined> {
  if (found.reads === 'names') {
    const names = await source.names(words);
    return names.length === 0 ? undefined : found.text(names);
  }
  const hits = await source.search(words);
  return hits.length === 0 ? undefined : found.text(hits);
}

function missingPage(page: string): string {
  return `no knowledge page ${page}`;
}

function linksOut(text: string): string[] {
  return [...new Set([...text.matchAll(PAGE_LINK)].map((match) => (match[1] ?? '').trim()))].filter((name) => name !== '');
}

function textArgument(args: Readonly<Record<string, unknown>>, key: string): string {
  const value = args[key];
  return typeof value === 'string' ? value : '';
}

export function knowledgeOperations(source: ContextSource, texts: KnowledgeTexts = ENGINE_KNOWLEDGE_TEXTS): readonly AgentOperation[] {
  return [
    {
      name: 'knowledge',
      description: 'Search the knowledge pages of closed tickets.',
      inputSchema: WORDS,
      call: (args) =>
        answered(async () => {
          const words = textArgument(args, 'words');
          return (await foundText(source, words, texts.found)) ?? texts.noMatch(words);
        }, texts),
    },
    {
      name: 'knowledge_topics',
      description: 'The names of the knowledge topics.',
      inputSchema: {},
      call: () =>
        answered(async () => {
          const topics = await source.topics();
          return topics.length === 0 ? texts.noTopics : topics.join('\n');
        }, texts),
    },
    {
      name: 'knowledge_read',
      description: 'One knowledge page, whole.',
      inputSchema: PAGE,
      call: (args) =>
        answered(async () => {
          const page = textArgument(args, 'page');
          return (await source.read(page)) ?? missingPage(page);
        }, texts),
    },
    {
      name: 'knowledge_links',
      description: 'The pages one knowledge page links to, and the pages that name it.',
      inputSchema: PAGE,
      call: (args) =>
        answered(async () => {
          const page = textArgument(args, 'page');
          const text = await source.read(page);
          if (text === undefined) return missingPage(page);
          const named = (await source.names(page)).filter((name) => name !== page);
          return [`links to: ${linksOut(text).join(', ')}`, `named by: ${named.join(', ')}`].join('\n');
        }, texts),
    },
  ];
}
