import { writeFileSync } from 'node:fs';
import { noteLog, setSection } from '../../processes/spec-flow/io/index.ts';
import { notePath } from '../../processes/spec-flow/values/index.ts';
import { folderRecord, type FolderRecord } from '../../loop-limits/folder-record.fixture.ts';
import type { RecordLocks } from '../../processes/spec-flow/io/index.ts';
import type { SpecRunRecord } from '../../processes/spec-flow/operators/index.ts';
import type { BoardColumn } from '../../processes/spec-flow/values/index.ts';

export type FakeFlowRecord = SpecRunRecord & {
  folder: FolderRecord;
  cards: BoardColumn[];
  decisions: string[];
  acts: string[];
  setSection(actor: string, section: string, body: string): Promise<void>;
  outsideLog(actor: string, line: string): Promise<void>;
  specText(): string;
  writeSpecSection(section: string, body: string): void;
};

export function fakeFlowRecord(id: string, spec: Record<string, string> = {}, locks?: RecordLocks): FakeFlowRecord {
  const folder = folderRecord({ id, title: `test ${id}`, branch: id, mode: 'run', auto: 'false', step: 'analyst', status: 'todo', ...spec }, locks);
  const { ports } = folder;
  const path = (actor: string): string => notePath(folder.spec.ticketFolder, actor);
  const cards: BoardColumn[] = [];
  const decisions: string[] = [];
  const acts: string[] = [];
  const acted = (act: string, answer = '') => async () => {
    acts.push(act);
    return answer;
  };
  return {
    ...folder.record,
    folder,
    cards,
    decisions,
    acts,
    setSection: (actor, section, body) => setSection(ports, path(actor), section, body),
    async outsideLog(actor, line) {
      await noteLog(ports, path(actor), line);
    },
    specText: folder.specText,
    writeSpecSection(section, body) {
      const [before = '', after = ''] = folder.specText().split('\n## Log\n');
      writeFileSync(folder.specPath, `${before.trimEnd()}\n\n## ${section}\n\n${body}\n\n## Log\n${after}`);
    },
    async addDecision(line) {
      decisions.push(line);
    },
    async moveCard(column) {
      cards.push(column);
    },
    async setAuto(on, autonomy) {
      acts.push(`auto ${on}`);
      await folder.record.setAuto(on, autonomy);
    },
    deleteSummary: async () => {
      acts.push('summary deleted');
    },
    async appendPostmortem(text) {
      acts.push(`postmortem: ${text}`);
    },
    async tickPostmortemAction(action, outcome) {
      acts.push(`tick ${action}: ${JSON.stringify(outcome)}`);
    },
    commitClosedSpec: acted('spec committed'),
    pullRequest: acted('pull request', 'pull request: https://example.invalid/pull/1'),
    postmortemCwd: async () => '',
    closeWorktree: acted('worktree closed'),
    actionPlace: () => ({
      ports: { documents: ports.documents, history: ports.history },
      place: { subjectKey: id, workingFolder: ports.place.repo, branch: id, indexDocument: folder.spec.index },
    }),
    hookNotice: async () => '',
  };
}
