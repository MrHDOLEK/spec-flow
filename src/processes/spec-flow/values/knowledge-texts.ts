import type { KnowledgeTexts } from '../../../core/process-engine/values/index.ts';

export const KNOWLEDGE_PAGES = 'Knowledge/Tickets';

export const SPEC_FLOW_KNOWLEDGE_TEXTS: KnowledgeTexts = {
  found: { reads: 'names', text: (names) => names.map((name) => `${KNOWLEDGE_PAGES}/${name}.md`).join('\n') },
  noMatch: (words) => `no page for ${words}`,
  noTopics: 'no topics: the vault listed none',
  failed: (reason) => reason,
};
