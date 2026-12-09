import type { ProcessEntry } from '#engine/api';

export type ResearchParts = Readonly<Record<string, never>>;

export function researchEntry(_parts: ResearchParts): ProcessEntry {
  return async () => ({ status: 'refused', message: 'the research definition is not built yet' });
}
