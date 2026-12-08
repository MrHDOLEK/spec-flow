import { type ActionOutcome, FlowFailure } from '../processes/spec-flow/values/index.ts';
import type { LineRecorder } from '../core/process-engine/storage/index.ts';
import { notFound } from '../adapters/note-write-lock/index.ts';
import type { SpecFlowPorts } from '../processes/spec-flow/io/index.ts';
import { checkedSection } from './note-lint.ts';
import { setSection } from './notes.ts';
import { onDefaultBranch } from '../adapters/version-history/index.ts';
import { INDEX_MARKER, type Spec, mapFrontmatter, readSpecLines, withFlags, writeSpecLines } from '../adapters/spec-files/index.ts';
import { escapeRegex } from '../lib/regex-literal/index.ts';

export const SUMMARY_MARKER = /^## Where it stands$/m;
export const FINAL_REVIEW_MARKER = /^## Final review$/m;

export function summaryPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/summary.md`;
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
  const tags = `[spec/${id}, step/${step}, branch/${ports.place.branchTag}, status/${status}]`;
  const logLine = `- ${now} — ${line}`;
  await recorder(logLine);
  writeSpecLines(spec.path, [
    ...mapFrontmatter(readSpecLines(spec.path), (existing) => {
      if (existing.startsWith('step: ')) return [`step: ${step}`];
      if (existing.startsWith('status: ')) return [`status: ${status}`];
      if (existing.startsWith('updated: ')) return [`updated: ${today}`];
      if (existing.startsWith('tags: ')) return [`tags: ${tags}`];
      return [existing];
    }),
    logLine,
  ]);
  const cardPrefix = new RegExp(`^\`#spec/${escapeRegex(id)}\` · \`#step/[a-z]*\``);
  const newIndex = [
    ...index.split('\n').map((existing) => {
      if (existing.startsWith('step: ')) return `step: ${step}`;
      if (existing.startsWith('status: ')) return `status: ${status}`;
      if (existing.startsWith('updated: ')) return `updated: ${today}`;
      if (existing.startsWith('tags: ')) return `tags: ${tags}`;
      return existing.replace(cardPrefix, `\`#spec/${id}\` · \`#step/${step}\``);
    }),
    logLine,
  ].join('\n');
  await ports.documents.write(spec.index, newIndex, INDEX_MARKER);
  if (summaryText) {
    const out: string[] = [];
    let skip = false;
    for (const existing of summaryText.split('\n')) {
      if (existing === '## Where it stands') {
        out.push(existing, '', `${step} · ${status} — ${line} (${now})`, '');
        skip = true;
        continue;
      }
      if (existing.startsWith('## ')) skip = false;
      if (!skip) out.push(existing);
    }
    await ports.documents.write(summary, out.join('\n'), SUMMARY_MARKER);
  }
}

async function writeFlags(ports: SpecFlowPorts, spec: Spec, mode: string, auto: boolean, autonomy: string): Promise<void> {
  const index = await ports.documents.read(spec.index, INDEX_MARKER);
  await ports.documents.write(spec.index, withFlags(index.split('\n'), mode, auto, autonomy).join('\n'), INDEX_MARKER);
  writeSpecLines(spec.path, withFlags(readSpecLines(spec.path), mode, auto, autonomy));
  spec.mode = mode;
  spec.auto = auto;
}

export const RUN_MODE = 'run';

export async function setAuto(ports: SpecFlowPorts, spec: Spec, on: boolean, autonomy = ''): Promise<void> {
  if (!on) {
    await writeFlags(ports, spec, spec.mode || 'session', false, autonomy);
    return;
  }
  if (onDefaultBranch(ports.place)) throw new FlowFailure(`auto refused: ${ports.place.branch} is the default branch`);
  await writeFlags(ports, spec, RUN_MODE, true, autonomy);
}

export const FINAL_REVIEW_WAITS = 'final review: waiting on the owner';

export async function writeFinalReview(ports: SpecFlowPorts, spec: Spec, body: string): Promise<void> {
  const path = summaryPath(spec);
  const summary = await ports.documents.read(path, SUMMARY_MARKER);
  if (!summary.split('\n').includes('## Final review')) {
    checkedSection('Final review', body);
    await ports.documents.write(path, `${summary}\n\n## Final review`, FINAL_REVIEW_MARKER);
  }
  await setSection(ports, path, 'Final review', body);
}

export async function finalReview(ports: SpecFlowPorts, spec: Spec, body: string): Promise<void> {
  await writeFinalReview(ports, spec, body);
  await bump(ports, spec, 'qa', 'blocked', FINAL_REVIEW_WAITS);
}

export async function deleteSummary(ports: SpecFlowPorts, spec: Spec): Promise<string> {
  return ports.documents.run('delete', { path: summaryPath(spec) });
}

export function postmortemPath(spec: { ticketFolder: string }): string {
  return `${spec.ticketFolder}/postmortem.md`;
}

const POSTMORTEM_MARKER = /^# /m;

export async function appendPostmortem(ports: SpecFlowPorts, spec: Spec, entry: string): Promise<void> {
  const path = postmortemPath(spec);
  if (notFound(await ports.documents.run('read', { path }))) {
    await ports.documents.run('create', { path, content: `# ${spec.id} — post-mortems` });
  }
  await ports.documents.read(path, POSTMORTEM_MARKER);
  await ports.documents.run('append', { path, content: `\n${entry.replace(/\n+$/, '')}` });
}

export const POSTMORTEM_ENTRY_HEADING = /^## \d{4}-\d{2}-\d{2} — /;
const REFUSED_MARK = ' — refused by the owner: ';
const LEFT_MARK = ' — left proposed: ';
const SETTLED_MARKS = [REFUSED_MARK, LEFT_MARK];
export type { ActionOutcome } from '../processes/spec-flow/values/index.ts';

export async function tickPostmortemAction(
  ports: SpecFlowPorts,
  spec: Spec,
  action: string,
  outcome: ActionOutcome,
): Promise<void> {
  const path = postmortemPath(spec);
  const lines = (await ports.documents.read(path, POSTMORTEM_MARKER)).split('\n');
  const open = `- [ ] ${action} — `;
  const entryStart = lines.findLastIndex((line) => POSTMORTEM_ENTRY_HEADING.test(line));
  if (entryStart < 0) throw new FlowFailure(`no post-mortem entry headed ## <date> — in ${path}`);
  const at = lines.findIndex(
    (line, index) => index > entryStart && line.startsWith(open) && !SETTLED_MARKS.some((mark) => line.includes(mark)),
  );
  if (at < 0) throw new FlowFailure(`no open action ${action} in the last entry of ${path}`);
  const line = lines[at] ?? '';
  if ('written' in outcome) lines[at] = `- [x] ${line.slice(6)} — written: ${outcome.written}`;
  else if ('refused' in outcome) lines[at] = `${line}${REFUSED_MARK}"${outcome.refused}"`;
  else lines[at] = `${line}${LEFT_MARK}${outcome.left}`;
  await ports.documents.write(path, lines.join('\n'), POSTMORTEM_MARKER);
}
