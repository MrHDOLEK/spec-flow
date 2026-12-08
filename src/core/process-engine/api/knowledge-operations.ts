import { z } from 'zod';
import type { ContextSource } from '../io/index.ts';
import type { AgentOperation } from './agent-operations.ts';

const PAGE_LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

const WORDS = { words: z.string().describe('the words to search the knowledge pages for') };
const PAGE = { page: z.string().describe('the name of one knowledge page') };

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

export function knowledgeOperations(source: ContextSource): readonly AgentOperation[] {
  return [
    {
      name: 'knowledge',
      description: 'Search the knowledge pages of closed tickets.',
      inputSchema: WORDS,
      call: async (args) => {
        const hits = await source.search(textArgument(args, 'words'));
        return hits.length === 0 ? 'no knowledge page matches' : hits.map((hit) => `${hit.name}: ${hit.excerpt}`).join('\n');
      },
    },
    {
      name: 'knowledge_topics',
      description: 'The names of the knowledge topics.',
      inputSchema: {},
      call: async () => {
        const topics = await source.topics();
        return topics.length === 0 ? 'no knowledge topics' : topics.join('\n');
      },
    },
    {
      name: 'knowledge_read',
      description: 'One knowledge page, whole.',
      inputSchema: PAGE,
      call: async (args) => {
        const page = textArgument(args, 'page');
        return (await source.read(page)) ?? missingPage(page);
      },
    },
    {
      name: 'knowledge_links',
      description: 'The pages one knowledge page links to, and the pages that name it.',
      inputSchema: PAGE,
      call: async (args) => {
        const page = textArgument(args, 'page');
        const text = await source.read(page);
        if (text === undefined) return missingPage(page);
        const named = (await source.search(page)).map((hit) => hit.name).filter((name) => name !== page);
        return [`links to: ${linksOut(text).join(', ')}`, `named by: ${named.join(', ')}`].join('\n');
      },
    },
  ];
}
