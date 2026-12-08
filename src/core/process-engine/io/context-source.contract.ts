import { describe, expect, it } from 'vitest';
import type { ContextSource } from './index.ts';

export type ContextPages = {
  readonly pages: Readonly<Record<string, string>>;
  readonly topics: readonly string[];
};

const PAGES: ContextPages = {
  pages: {
    'Billing retries': '# Billing retries\n\nA Payment retries three times with a growing wait.',
    'Login limits': '# Login limits\n\nA login fails after five wrong passwords.',
  },
  topics: ['Billing', 'Security'],
};

export function contextSourceContract(name: string, setUp: (pages: ContextPages) => Promise<ContextSource>): void {
  describe(`context source contract: ${name}`, () => {
    it('a search finds each page that holds every word, in any letter case', async () => {
      const source = await setUp(PAGES);

      const hits = await source.search('payment RETRIES');

      expect(hits.map((hit) => hit.name)).toEqual(['Billing retries']);
    });

    it('a search for a word no page holds finds nothing', async () => {
      const source = await setUp(PAGES);

      const hits = await source.search('kangaroo');

      expect(hits).toEqual([]);
    });

    it.each(['', ' \t\n'])('a search with blank words %j finds nothing', async (blank) => {
      const source = await setUp(PAGES);

      const hits = await source.search(blank);

      expect(hits).toEqual([]);
    });

    it('names gives the names of the pages that a search finds', async () => {
      const source = await setUp(PAGES);

      const names = await source.names('payment RETRIES');

      expect(names).toEqual(['Billing retries']);
    });

    it('a read gives the text of a page by its name', async () => {
      const source = await setUp(PAGES);

      const text = await source.read('Login limits');

      expect(text).toContain('five wrong passwords');
    });

    it('a read of a name without a page gives undefined', async () => {
      const source = await setUp(PAGES);

      const text = await source.read('Unknown page');

      expect(text).toBeUndefined();
    });

    it('the topics are the topic names, in order', async () => {
      const source = await setUp(PAGES);

      const topics = await source.topics();

      expect(topics).toEqual(['Billing', 'Security']);
    });
  });
}
