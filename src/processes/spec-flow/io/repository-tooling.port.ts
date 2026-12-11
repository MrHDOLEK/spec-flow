import type { ToolingFacts } from '../values/index.ts';

export interface RepositoryTooling {
  facts(repo: string): ToolingFacts;
}
