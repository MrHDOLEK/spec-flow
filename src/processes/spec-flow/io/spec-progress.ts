import { notFound } from '../../../core/process-engine/io/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import { setSection } from './notes.ts';
import {
  type ActionOutcome,
  FINAL_REVIEW_HEADING,
  FINAL_REVIEW_MARKER,
  FINAL_REVIEW_SECTION,
  FINAL_REVIEW_STEP,
  FINAL_REVIEW_WAITS,
  FlowFailure,
  INDEX_MARKER,
  LEFT_MARK,
  POSTMORTEM_ENTRY_HEADING,
  POSTMORTEM_MARKER,
  REFUSED_MARK,
  RUN_MODE,
  SESSION_MODE,
  SUMMARY_MARKER,
  type Spec,
  WHERE_IT_STANDS,
  autoRefusal,
  cardPrefix,
  cardTags,
  fileText,
  linesOf,
  mapFrontmatter,
  noOpenAction,
  noPostmortemEntry,
  noSpecFile,
  postmortemPath,
  postmortemTitle,
  specTags,
  summaryPath,
  withFlags,
} from '../values/index.ts';
import { setSection as textWithSection } from '../../../lib/markdown-sections/index.ts';

const SETTLED_MARKS = [REFUSED_MARK, LEFT_MARK];
const DEFAULT_BRANCH_NAMES = ['main', 'master'];

function specLines(ports: SpecFlowPorts, path: string): string[] {
  const text = ports.files.read(path);
  if (text === undefined) throw new FlowFailure(noSpecFile(path));
  return linesOf(text);
}

function writeSpecLines(ports: SpecFlowPorts, path: string, lines: string[]): void {
  ports.files.write(path, fileText(lines));
}

export async function onDefaultBranch(ports: SpecFlowPorts): Promise<boolean> {
  const { repo, branch } = ports.place;
  return [...DEFAULT_BRANCH_NAMES, await ports.history.defaultBranch(repo)].includes(branch);
}

export async function bump(
  ports: SpecFlowPorts,
  spec: Spec,
  step: string,
  status: string,
  line: string,
  recorder: LineRecorder = async () => {},
): Promise<void> {
  const index = await ports.documents.read(spec.index, INDEX_MARKER);
  const summary = summaryPath(spec);
  const summaryText = notFound(await ports.documents.run('read', { path: summary }))
    ? ''
    : await ports.documents.read(summary, SUMMARY_MARKER);
  const { id } = spec;
  const today = ports.clock.today();
  const now = ports.clock.now();
  const tags = specTags(id, step, ports.place.branchTag, status);
  const logLine = `- ${now} — ${line}`;
  await recorder(logLine);
  writeSpecLines(ports, spec.path, [
    ...mapFrontmatter(specLines(ports, spec.path), (existing) => {
      if (existing.startsWith('step: ')) return [`step: ${step}`];
      if (existing.startsWith('status: ')) return [`status: ${status}`];
      if (existing.startsWith('updated: ')) return [`updated: ${today}`];
      if (existing.startsWith('tags: ')) return [`tags: ${tags}`];
      return [existing];
    }),
    logLine,
  ]);
  const prefix = cardPrefix(id);
  const newIndex = [
    ...index.split('\n').map((existing) => {
      if (existing.startsWith('step: ')) return `step: ${step}`;
      if (existing.startsWith('status: ')) return `status: ${status}`;
      if (existing.startsWith('updated: ')) return `updated: ${today}`;
      if (existing.startsWith('tags: ')) return `tags: ${tags}`;
      return existing.replace(prefix, cardTags(id, step));
    }),
    logLine,
  ].join('\n');
  await ports.documents.write(spec.index, newIndex, INDEX_MARKER);
  if (summaryText) {
    const { text } = textWithSection(summaryText, WHERE_IT_STANDS, [`${step} · ${status} — ${line} (${now})`]);
    await ports.documents.write(summary, text, SUMMARY_MARKER);
  }
}

async function writeFlags(ports: SpecFlowPorts, spec: Spec, mode: string, auto: boolean, autonomy: string): Promise<void> {
  const index = await ports.documents.read(spec.index, INDEX_MARKER);
  await ports.documents.write(spec.index, withFlags(index.split('\n'), mode, auto, autonomy).join('\n'), INDEX_MARKER);
  writeSpecLines(ports, spec.path, withFlags(specLines(ports, spec.path), mode, auto, autonomy));
  spec.mode = mode;
  spec.auto = auto;
}

export async function setAuto(ports: SpecFlowPorts, spec: Spec, on: boolean, autonomy = ''): Promise<void> {
  if (!on) {
    await writeFlags(ports, spec, spec.mode || SESSION_MODE, false, autonomy);
    return;
  }
  if (await onDefaultBranch(ports)) throw new FlowFailure(autoRefusal(ports.place.branch));
  await writeFlags(ports, spec, RUN_MODE, true, autonomy);
}

export async function writeFinalReview(ports: SpecFlowPorts, spec: Spec, body: string): Promise<void> {
  const path = summaryPath(spec);
  const current = await ports.documents.read(path, SUMMARY_MARKER);
  if (!current.split('\n').includes(FINAL_REVIEW_HEADING)) {
    ports.noteRules.checkedSection(FINAL_REVIEW_SECTION, body);
    await ports.documents.write(path, `${current}\n\n${FINAL_REVIEW_HEADING}`, FINAL_REVIEW_MARKER);
  }
  await setSection(ports, path, FINAL_REVIEW_SECTION, body);
}

export async function finalReview(ports: SpecFlowPorts, spec: Spec, body: string): Promise<void> {
  await writeFinalReview(ports, spec, body);
  await bump(ports, spec, FINAL_REVIEW_STEP, 'blocked', FINAL_REVIEW_WAITS);
}

export async function deleteSummary(ports: SpecFlowPorts, spec: Spec): Promise<string> {
  return ports.documents.run('delete', { path: summaryPath(spec) });
}

export async function appendPostmortem(ports: SpecFlowPorts, spec: Spec, entry: string): Promise<void> {
  const path = postmortemPath(spec);
  if (notFound(await ports.documents.run('read', { path }))) {
    await ports.documents.run('create', { path, content: postmortemTitle(spec.id) });
  }
  await ports.documents.read(path, POSTMORTEM_MARKER);
  await ports.documents.run('append', { path, content: `\n${entry.replace(/\n+$/, '')}` });
}

export async function tickPostmortemAction(ports: SpecFlowPorts, spec: Spec, action: string, outcome: ActionOutcome): Promise<void> {
  const path = postmortemPath(spec);
  const lines = (await ports.documents.read(path, POSTMORTEM_MARKER)).split('\n');
  const open = `- [ ] ${action} — `;
  const entryStart = lines.findLastIndex((line) => POSTMORTEM_ENTRY_HEADING.test(line));
  if (entryStart < 0) throw new FlowFailure(noPostmortemEntry(path));
  const at = lines.findIndex(
    (line, index) => index > entryStart && line.startsWith(open) && !SETTLED_MARKS.some((mark) => line.includes(mark)),
  );
  if (at < 0) throw new FlowFailure(noOpenAction(action, path));
  const line = lines[at] ?? '';
  if ('written' in outcome) lines[at] = `- [x] ${line.substring(6)} — written: ${outcome.written}`;
  else if ('refused' in outcome) lines[at] = `${line}${REFUSED_MARK}"${outcome.refused}"`;
  else lines[at] = `${line}${LEFT_MARK}${outcome.left}`;
  await ports.documents.write(path, lines.join('\n'), POSTMORTEM_MARKER);
}
