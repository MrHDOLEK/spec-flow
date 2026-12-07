import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TextClock } from '../lib/clock/index.ts';
import type { FlowContext } from '../flow-record/flow-context.ts';
import { notePath } from '../flow-record/notes.ts';
import { scratchFlow } from '../flow-record/scratch-flow.fixture.ts';
import { fieldOf } from '../flow-record/spec-file.ts';
import { type Spec, specOf } from '../flow-record/spec-resolution.ts';
import type { FlowRecord } from '../processes/spec-flow/io/index.ts';
import { vaultSpecRecord } from '../vault-flow/spec-record.ts';

export type FolderRecord = Pick<FlowRecord, 'noteText' | 'noteLog' | 'bump'> & {
  record: FlowRecord;
  folder: string;
  specPath: string;
  ctx: FlowContext;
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

export function folderRecord(specFrontmatter: Record<string, string>): FolderRecord {
  const id = specFrontmatter.id ?? 'ZZ-1';
  const { folder, vaultFolder, specRoot, ctx } = scratchFlow({ clock: COUNTING_CLOCK });
  ctx.place = { ...ctx.place, branch: id, branchTag: id };
  const specPath = join(specRoot, `${id}-a-test.md`);
  const frontmatter = ['---', ...Object.entries(specFrontmatter).map(([key, value]) => `${key}: ${value}`), '---'];
  writeFileSync(specPath, [...frontmatter, '<!-- spec-card -->', '', '## Log', ''].join('\n'));
  const spec = specOf(ctx, specPath, readFileSync(specPath, 'utf8'));
  mkdirSync(join(vaultFolder, spec.ticketFolder), { recursive: true });
  writeFileSync(join(vaultFolder, spec.index), `${frontmatter.join('\n')}\n`);
  const specText = (): string => readFileSync(specPath, 'utf8');
  const record = vaultSpecRecord(ctx, spec);

  return {
    record,
    folder,
    specPath,
    ctx,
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
