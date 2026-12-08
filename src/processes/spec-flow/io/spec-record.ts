import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DEDICATED_LINE, dedicatedBranchOf, specRelativePath } from '../../../adapters/spec-files/index.ts';
import { openPullRequest, commitClosedSpec, mainCheckoutOf, worktreeClose } from '../../../adapters/version-history/index.ts';
import { notFound } from '../../../core/process-engine/io/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import { moveCard } from './board-cards.ts';
import { placeholderNotice } from './project-hook.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import type { FlowRecord } from './spec-records.port.ts';
import { autoAnswers, noteLog, openNote, sectionLine, setSection } from './notes.ts';
import { appendPostmortem, bump, deleteSummary, onDefaultBranch, setAuto, tickPostmortemAction } from './spec-progress.ts';
import {
  type BoardColumn,
  type BumpStatus,
  type CriticLevel,
  FlowFailure,
  LOG_MARKER,
  SESSION_MODE,
  type Spec,
  type SpecFacts,
  fieldOf,
  frontmatterHas,
  isActor,
  linesOf,
  logLines,
  notePath,
  sectionBody,
  summaryPath,
  withRowResults,
} from '../values/index.ts';

const CRITIC_LEVELS: readonly CriticLevel[] = ['hard', 'balanced', 'none'];
const ISSUE_BRANCH = /^[0-9]+$/;

function criticLevel(critic: string): CriticLevel {
  const level = CRITIC_LEVELS.find((candidate) => candidate === critic);
  if (!level) throw new FlowFailure(`no critic level '${critic}': the levels are ${CRITIC_LEVELS.join(', ')}`);
  return level;
}

export function pullRequestTitle(spec: Spec, branch: string): { title: string; body: string } {
  if (ISSUE_BRANCH.test(branch)) return { title: `#${branch} - ${spec.title}`, body: `Closes #${branch}` };
  return { title: `- ${spec.id} ${spec.title}`, body: `Spec ${spec.id}` };
}

export function vaultSpecRecord(ports: SpecFlowPorts, spec: Spec, closedText = ''): FlowRecord {
  const path = (actor: string): string => notePath(spec.ticketFolder, actor);
  let repo = ports.place.repo;
  let lastText = closedText;
  const specText = (): string => {
    if (existsSync(spec.path) || !lastText) lastText = readFileSync(spec.path, 'utf8');
    return lastText;
  };
  const held = (): void => {
    if (!existsSync(spec.path)) {
      throw new FlowFailure(`${spec.id} is closed, and no checkout holds ${specRelativePath(ports, spec.path)}: the run writes it no more`);
    }
  };

  const noteText = async (actor: string): Promise<string | undefined> => {
    if (!isActor(actor)) return undefined;
    if (notFound(await ports.documents.run('read', { path: path(actor) }))) return undefined;
    return ports.documents.read(path(actor), LOG_MARKER);
  };

  return {
    async spec(): Promise<SpecFacts> {
      const text = specText();
      return {
        id: spec.id,
        title: spec.title,
        specPath: spec.path,
        repo,
        branch: fieldOf(text, 'branch'),
        mode: fieldOf(text, 'mode') || SESSION_MODE,
        auto: frontmatterHas(linesOf(text), 'auto: true'),
        autonomy: fieldOf(text, 'autonomy'),
        step: fieldOf(text, 'step'),
        status: fieldOf(text, 'status'),
      };
    },
    specLog: async () => logLines(specText()),
    noteText,
    noteLog: async (actor, line, recorder) => {
      await noteLog(ports, path(actor), line, recorder);
    },
    bump: async (step: string, status: BumpStatus, line: string, recorder?: LineRecorder) => {
      held();
      await bump(ports, spec, step, status, line, recorder);
    },
    async clarify(actor) {
      return sectionBody(await noteText(actor), 'Clarify');
    },
    setClarify: (actor, body) => setSection(ports, path(actor), 'Clarify', body),
    async addDecision(line) {
      await sectionLine(ports, summaryPath(spec), 'Decisions', line);
    },
    openNote: (actor, critic, title, recorder) => openNote(ports, spec, actor, criticLevel(critic), title, recorder),
    async sectionLine(actor, section, text) {
      await sectionLine(ports, path(actor), section, text);
    },
    moveCard: (column: BoardColumn) => moveCard(ports, spec, column, column === 'Done' ? 'x' : ' '),
    setAuto: async (on, autonomy) => {
      held();
      await setAuto(ports, spec, on, autonomy);
    },
    autoAnswers: () => autoAnswers(ports, spec),
    async deleteSummary() {
      await deleteSummary(ports, spec);
    },
    appendPostmortem: (text) => appendPostmortem(ports, spec, text),
    tickPostmortemAction: (action, outcome) => tickPostmortemAction(ports, spec, action, outcome),
    async pullRequest() {
      const branch = fieldOf(specText(), 'branch');
      const { title, body } = pullRequestTitle(spec, branch);
      return openPullRequest({ ...ports.place, repo, branch }, { title, body: `${body}\n\n${specRelativePath(ports, spec.path)}` });
    },
    async commitClosedSpec() {
      return (commitClosedSpec(repo, spec.path, spec.id) ?? '').split('\n')[0] ?? '';
    },
    async postmortemCwd() {
      return linesOf(specText()).includes(DEDICATED_LINE) ? mainCheckoutOf(repo) : repo;
    },
    async closeWorktree() {
      if (!existsSync(spec.path)) return '';
      specText();
      const answer = worktreeClose(repo, dedicatedBranchOf(spec.path));
      if (answer.closed && answer.main) repo = answer.main;
      return answer.text;
    },
    async writeRowResults(results) {
      held();
      writeFileSync(spec.path, withRowResults(readFileSync(spec.path, 'utf8'), results));
    },
    hookNotice: async () => placeholderNotice(ports) ?? '',
    branchFacts: async () => ({ branch: ports.place.branch, onDefault: await onDefaultBranch(ports) }),
  };
}
