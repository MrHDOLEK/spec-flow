import type { ContextHit, ContextSource, Documents } from '../../core/process-engine/io/index.ts';
import { KNOWLEDGE_PAGES, KNOWLEDGE_TOPICS, knowledgeListing, knowledgeNamesIn } from './knowledge-names.ts';
import { NOTE_MISSING, VAULT_SILENT, knowledgeRead, knowledgeSearch } from './knowledge-pages.ts';

const EXCERPT_LENGTH = 120;
const PAGE_PREFIX = `${KNOWLEDGE_PAGES}/`;
const PAGE_SUFFIX = '.md';
const FOUND_PAGES = 0;
const NO_PAGE = 1;
const VAULT_ERROR_LEAD = 'Error: ';

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

function unreadPage(name: string): Error {
  return new Error(`the knowledge page ${name} did not read`);
}

export class KnowledgeSource implements ContextSource {
  readonly #documents: Documents;

  constructor(documents: Documents) {
    this.#documents = documents;
  }

  async search(words: string): Promise<readonly ContextHit[]> {
    const hits: ContextHit[] = [];
    for (const name of await this.names(words)) {
      const text = await this.read(name);
      if (text === undefined) throw unreadPage(name);
      hits.push({ name, excerpt: text.slice(0, EXCERPT_LENGTH) });
    }
    return hits;
  }

  async names(words: string): Promise<readonly string[]> {
    if (words.trim() === '') return [];
    const answer = await knowledgeSearch(this.#documents, words);
    if (answer.code === NO_PAGE) return [];
    if (answer.code !== FOUND_PAGES) throw new Error(VAULT_SILENT);
    return answer.text
      .split('\n')
      .filter((line) => line.startsWith(PAGE_PREFIX) && line.endsWith(PAGE_SUFFIX))
      .map((line) => line.slice(PAGE_PREFIX.length, -PAGE_SUFFIX.length))
      .sort(byName);
  }

  async read(name: string): Promise<string | undefined> {
    const text = await knowledgeRead(this.#documents, `${PAGE_PREFIX}${name}${PAGE_SUFFIX}`);
    if (text === undefined) throw unreadPage(name);
    return text === NOTE_MISSING ? undefined : text;
  }

  async topics(): Promise<readonly string[]> {
    const listed = await knowledgeListing(this.#documents);
    if (listed.trim() === '' || listed.startsWith(VAULT_ERROR_LEAD)) throw new Error(VAULT_SILENT);
    return knowledgeNamesIn(listed, KNOWLEDGE_TOPICS).sort(byName);
  }
}
