import type { KnowledgeRecord } from '../../processes/spec-flow/io/index.ts';
import { knowledgeOpenRefusal } from './knowledge-names.ts';
import { knowledgeWrite } from './knowledge-pages.ts';

export const vaultKnowledgeRecord: KnowledgeRecord = {
  openRefusal: knowledgeOpenRefusal,
  write: knowledgeWrite,
};
