import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TextClock } from '../lib/clock/index.ts';
import type { RecordLocks, SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { fieldOf, notePath, type Spec } from '../processes/spec-flow/values/index.ts';
import { scratchFlow } from '../flow-record/scratch-flow.fixture.ts';
import { specOf } from '../adapters/spec-files/index.ts';
import { type FlowRecord, vaultSpecRecord } from '../processes/spec-flow/io/index.ts';
export type FolderRecord = Pick<FlowRecord, 'noteText' | 'noteLog' | 'bump'> & {
  record: FlowRecord;
  folder: string;
  specPath: string;
  ports: SpecFlowPorts;
  spec: Spec;
  notePath(actor: string): string;
  openNote(actor: string): Promise<void>;
  sectionLine(actor: string, section: string, text: string): Promise<void>;
  specText(): string;
  place(): { step: string; status: string };
};

let minute = 0;

const COUNTING_CLOCK: TextClock = {
  now() {
    minute += 1;
    return `2026-12-03 ${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  },
  today: () => '2026-12-03',
};

export function folderRecord(specFrontmatter: Record<string, string>, locks?: RecordLocks): FolderRecord {
  const id = specFrontmatter.id ?? 'ZZ-1';
  const { folder, vaultFolder, specRoot, ports } = scratchFlow({ clock: COUNTING_CLOCK, locks });
  ports.place = { ...ports.place, branch: id, branchTag: id };
  const specPath = join(specRoot, `${id}-a-test.md`);
  const frontmatter = ['---', ...Object.entries(specFrontmatter).map(([key, value]) => `${key}: ${value}`), '---'];
  writeFileSync(specPath, [...frontmatter, '<!-- spec-card -->', '', '## Log', ''].join('\n'));
  const spec = specOf(ports, specPath, readFileSync(specPath, 'utf8'));
  mkdirSync(join(vaultFolder, spec.ticketFolder), { recursive: true });
  writeFileSync(join(vaultFolder, spec.index), `${frontmatter.join('\n')}\n`);
  const specText = (): string => readFileSync(specPath, 'utf8');
  const record = vaultSpecRecord(ports, spec);

  return {
    record,
    folder,
    specPath,
    ports,
    spec,
    notePath: (actor) => join(vaultFolder, notePath(spec.ticketFolder, actor)),
    openNote: (actor) => record.openNote(actor, 'hard', actor),
    sectionLine: (actor, section, text) => record.sectionLine(actor, section, text),
    specText,
    place: () => ({ step: fieldOf(specText(), 'step'), status: fieldOf(specText(), 'status') }),
    noteText: record.noteText,
    noteLog: record.noteLog,
    bump: record.bump,
  };
}
