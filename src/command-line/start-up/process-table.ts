import type { ProcessEntry } from '#engine/api';
import type { ResearchChoices } from './research-launch.ts';
import { researchRow, type RowPlace } from './research.root.ts';

type EntryLoader = (place: RowPlace) => Promise<ProcessEntry>;

export type ProcessTable = Readonly<Record<string, EntryLoader>>;

export function processTable(research: ResearchChoices = {}): ProcessTable {
  return {
    research: (place) => researchRow(place, research),
  };
}

const PROCESS_TABLE: ProcessTable = processTable();

export const PROCESS_NAMES: readonly string[] = Object.keys(PROCESS_TABLE);

export function processEntry(name: string, place: RowPlace, table: ProcessTable = PROCESS_TABLE): Promise<ProcessEntry> {
  const names = Object.keys(table);
  const load = Object.hasOwn(table, name) ? table[name] : undefined;
  if (load === undefined) throw new Error(`no process named ${name}, only ${names.join(', ')}`);
  return load(place);
}
