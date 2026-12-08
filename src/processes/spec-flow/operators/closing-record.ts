import type { ActionPlace } from '../../../core/process-engine/io/index.ts';
import type { FlowRecord, SpecFlowPorts } from '../io/index.ts';
import { DEDICATED_LINE, type Spec, dedicatedBranchOf, fieldOf, linesOf, pullRequestBody, pullRequestTitle, repositoryRelative } from '../values/index.ts';

export interface ClosingRecord {
  commitClosedSpec(): Promise<string>;
  pullRequest(): Promise<string>;
  postmortemCwd(): Promise<string>;
  closeWorktree(): Promise<string>;
  actionPlace(): ActionPlace;
}

export type SpecRunRecord = FlowRecord & ClosingRecord;

function closingRecord(ports: SpecFlowPorts, spec: Spec, closedText = ''): ClosingRecord {
  let repo = ports.place.repo;
  let lastText = closedText;
  const specText = (): string => {
    lastText = ports.files.read(spec.path) ?? lastText;
    return lastText;
  };
  return {
    async pullRequest() {
      const branch = fieldOf(specText(), 'branch');
      const { title, body } = pullRequestTitle(spec, branch);
      return ports.closing.pullRequest({ ...ports.place, repo, branch }, { title, body: pullRequestBody(body, repositoryRelative(ports.place.repo, spec.path)) });
    },
    async commitClosedSpec() {
      return ((await ports.closing.commitSpec(repo, spec.path, spec.id)) ?? '').split('\n')[0] ?? '';
    },
    async postmortemCwd() {
      return linesOf(specText()).includes(DEDICATED_LINE) ? ports.closing.mainCheckout(repo) : repo;
    },
    actionPlace() {
      const place = { subjectKey: spec.id, workingFolder: repo, branch: fieldOf(specText(), 'branch') || undefined, indexDocument: spec.index };
      return { ports: { documents: ports.documents, history: ports.history }, place };
    },
    async closeWorktree() {
      if (!ports.files.has(spec.path)) return '';
      const answer = await ports.closing.closeWorktree(repo, dedicatedBranchOf(specText()));
      if (answer.closed && answer.main) repo = answer.main;
      return answer.text;
    },
  };
}

export function specRunRecord(record: FlowRecord, ports: SpecFlowPorts, spec: Spec, closedText = ''): SpecRunRecord {
  return Object.assign(record, closingRecord(ports, spec, closedText));
}
