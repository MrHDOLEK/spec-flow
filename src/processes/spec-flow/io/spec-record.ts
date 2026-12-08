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
  CLARIFY_SECTION,
  CRITIC_LEVELS,
  type CriticLevel,
  closedSpecRefusal,
  criticLevelRefusal,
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
  repositoryRelative,
  sectionBody,
  summaryPath,
  withRowResults,
} from '../values/index.ts';

function criticLevel(critic: string): CriticLevel {
  const level = CRITIC_LEVELS.find((candidate) => candidate === critic);
  if (!level) throw new FlowFailure(criticLevelRefusal(critic));
  return level;
}

export function vaultSpecRecord(ports: SpecFlowPorts, spec: Spec, closedText = ''): FlowRecord {
  const path = (actor: string): string => notePath(spec.ticketFolder, actor);
  const repo = ports.place.repo;
  let lastText = closedText;
  const specText = (): string => {
    if (ports.files.has(spec.path) || !lastText) lastText = ports.files.read(spec.path) ?? lastText;
    return lastText;
  };
  const held = (): void => {
    if (!ports.files.has(spec.path)) throw new FlowFailure(closedSpecRefusal(spec.id, repositoryRelative(repo, spec.path)));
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
      return sectionBody(await noteText(actor), CLARIFY_SECTION);
    },
    setClarify: (actor, body) => setSection(ports, path(actor), CLARIFY_SECTION, body),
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
    async writeRowResults(results) {
      held();
      ports.files.write(spec.path, withRowResults(ports.files.read(spec.path) ?? '', results));
    },
    hookNotice: async () => placeholderNotice(ports) ?? '',
    branchFacts: async () => ({ branch: ports.place.branch, onDefault: await onDefaultBranch(ports) }),
  };
}
