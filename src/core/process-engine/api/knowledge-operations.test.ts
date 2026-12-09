import { describe, expect, it } from 'vitest';
import { MemoryContextSource } from '../io/context-source.fixture.ts';
import type { ContextSource } from '../io/index.ts';
import type { AgentOperation } from './agent-operations.ts';
import { knowledgeOperations } from './knowledge-operations.ts';

const PAGES = {
  'retry-budget': 'A retry budget caps the calls. See [[backoff|the backoff page]] and [[clock#waits]].',
  backoff: 'Backoff waits longer after each retry-budget miss.',
  clock: 'The clock gives the time.',
};

function operation(name: string): AgentOperation {
  const found = knowledgeOperations(new MemoryContextSource(PAGES, ['waits', 'limits'])).find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no agent tool ${name}`);
  return found;
}

const UNREADABLE: ContextSource = {
  search: async () => [],
  names: async () => [],
  read: async () => {
    throw new Error('the page did not read');
  },
  topics: async () => [],
};

describe('engine knowledge tools', () => {
  it('the engine serves the four knowledge tools by their tool names', () => {
    const source = new MemoryContextSource(PAGES);

    const names = knowledgeOperations(source).map((candidate) => candidate.name);

    expect(names).toEqual(['knowledge', 'knowledge_topics', 'knowledge_read', 'knowledge_links']);
  });

  it('knowledge answers one line per page that holds every word', async () => {
    const search = operation('knowledge');

    const answer = await search.call({ words: 'retry calls' });

    expect(answer).toBe(`retry-budget: ${PAGES['retry-budget']}`);
  });

  it('knowledge_topics answers the topic names in order', async () => {
    const topics = operation('knowledge_topics');

    const answer = await topics.call({});

    expect(answer).toBe('limits\nwaits');
  });

  it('knowledge_read answers the whole page', async () => {
    const read = operation('knowledge_read');

    const answer = await read.call({ page: 'clock' });

    expect(answer).toBe(PAGES.clock);
  });

  it('knowledge_read answers a missing page with one line', async () => {
    const read = operation('knowledge_read');

    const answer = await read.call({ page: 'nowhere' });

    expect(answer).toBe('no knowledge page nowhere');
  });

  it('knowledge_read answers a source that fails with the failed text', async () => {
    const read = knowledgeOperations(UNREADABLE).find((candidate) => candidate.name === 'knowledge_read');

    const answer = await read?.call({ page: 'clock' });

    expect(answer).toBe('no knowledge answer: the page did not read');
  });

  it('knowledge_links answers the pages a page links to and the pages that name it', async () => {
    const links = operation('knowledge_links');

    const answer = await links.call({ page: 'retry-budget' });

    expect(answer).toBe('links to: backoff, clock\nnamed by: backoff');
  });
});
