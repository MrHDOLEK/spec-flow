import type { ProcessEntry } from '#engine/api';

type EntryLoader = () => Promise<ProcessEntry>;

export type ProcessTable = Readonly<Record<string, EntryLoader>>;

const PROCESS_TABLE: ProcessTable = {
  research: async () => (await import('#processes/research/api')).researchEntry({}),
};

export const PROCESS_NAMES: readonly string[] = Object.keys(PROCESS_TABLE);

export function processEntry(name: string, table: ProcessTable = PROCESS_TABLE): Promise<ProcessEntry> {
  const names = Object.keys(table);
  const load = Object.hasOwn(table, name) ? table[name] : undefined;
  if (load === undefined) throw new Error(`no process named ${name}, only ${names.join(', ')}`);
  return load();
}
