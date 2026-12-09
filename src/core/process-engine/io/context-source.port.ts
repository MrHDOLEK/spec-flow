import type { ContextHit } from '../values/index.ts';

export type { ContextHit };

export interface ContextSource {
  search(words: string): Promise<readonly ContextHit[]>;
  names(words: string): Promise<readonly string[]>;
  read(name: string): Promise<string | undefined>;
  topics(): Promise<readonly string[]>;
}
