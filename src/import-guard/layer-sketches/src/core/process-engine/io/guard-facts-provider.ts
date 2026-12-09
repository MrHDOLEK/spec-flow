import type { ExecutionPlaceFacts } from '../values/index.ts';
import type { Documents } from './documents.ts';

export interface GuardFactsProvider {
  readonly fact: string;
  read(at: ExecutionPlaceFacts, documents: Documents): Promise<unknown>;
}
