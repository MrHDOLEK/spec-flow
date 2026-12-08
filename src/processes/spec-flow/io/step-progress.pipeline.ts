import { notFound } from '../../../core/process-engine/io/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import { setSection as textWithSection } from '../../../lib/markdown-sections/index.ts';
import { Pipeline } from '../../../lib/pipeline/index.ts';
import type { SpecFlowPorts } from './spec-flow-ports.ts';
import {
  FlowFailure,
  INDEX_MARKER,
  SUMMARY_MARKER,
  type Spec,
  WHERE_IT_STANDS,
  cardPrefix,
  cardTags,
  fileText,
  linesOf,
  mapFrontmatter,
  noSpecFile,
  specTags,
  summaryPath,
} from '../values/index.ts';

export type StepProgress = {
  readonly spec: Spec;
  readonly step: string;
  readonly status: string;
  readonly line: string;
  readonly recorder: LineRecorder;
};

type Stamp = { readonly today: string; readonly now: string; readonly tags: string; readonly logLine: string };

type ReadNotes = StepProgress & Stamp & { readonly index: string; readonly summary: string };

type ReadTexts = ReadNotes & { readonly specLines: readonly string[] };

type BumpedTexts = { readonly spec: Spec; readonly specFile: string; readonly index: string; readonly summary: string | undefined };

function frontmatterBumped(existing: string, progress: ReadNotes): string | undefined {
  if (existing.startsWith('step: ')) return `step: ${progress.step}`;
  if (existing.startsWith('status: ')) return `status: ${progress.status}`;
  if (existing.startsWith('updated: ')) return `updated: ${progress.today}`;
  if (existing.startsWith('tags: ')) return `tags: ${progress.tags}`;
  return undefined;
}

function bumpSpecFile(texts: ReadTexts): string {
  return fileText([...mapFrontmatter([...texts.specLines], (existing) => [frontmatterBumped(existing, texts) ?? existing]), texts.logLine]);
}

function bumpIndex(texts: ReadTexts): string {
  const prefix = cardPrefix(texts.spec.id);
  const cardLine = cardTags(texts.spec.id, texts.step);
  return [...texts.index.split('\n').map((existing) => frontmatterBumped(existing, texts) ?? existing.replace(prefix, cardLine)), texts.logLine].join('\n');
}

function bumpSummary(texts: ReadTexts): string | undefined {
  if (!texts.summary) return undefined;
  return textWithSection(texts.summary, WHERE_IT_STANDS, [`${texts.step} · ${texts.status} — ${texts.line} (${texts.now})`]).text;
}

async function readNotes(ports: SpecFlowPorts, progress: StepProgress): Promise<ReadNotes> {
  const index = await ports.documents.read(progress.spec.index, INDEX_MARKER);
  const path = summaryPath(progress.spec);
  const summary = notFound(await ports.documents.run('read', { path })) ? '' : await ports.documents.read(path, SUMMARY_MARKER);
  const now = ports.clock.now();
  return {
    ...progress,
    index,
    summary,
    today: ports.clock.today(),
    now,
    tags: specTags(progress.spec.id, progress.step, ports.place.branchTag, progress.status),
    logLine: `- ${now} — ${progress.line}`,
  };
}

function readSpecFile(ports: SpecFlowPorts, notes: ReadNotes): ReadTexts {
  const text = ports.files.read(notes.spec.path);
  if (text === undefined) throw new FlowFailure(noSpecFile(notes.spec.path));
  return { ...notes, specLines: linesOf(text) };
}

async function writeTexts(ports: SpecFlowPorts, bumped: BumpedTexts): Promise<void> {
  ports.files.write(bumped.spec.path, bumped.specFile);
  await ports.documents.write(bumped.spec.index, bumped.index, INDEX_MARKER);
  if (bumped.summary !== undefined) await ports.documents.write(summaryPath(bumped.spec), bumped.summary, SUMMARY_MARKER);
}

export function stepProgressPipeline(ports: SpecFlowPorts): Pipeline<StepProgress, void> {
  return Pipeline.of({ name: 'index read', apply: (progress: StepProgress) => readNotes(ports, progress) })
    .pipe({
      name: 'line recorded',
      apply: async (notes: ReadNotes) => {
        await notes.recorder(notes.logLine);
        return notes;
      },
    })
    .pipe({ name: 'file read', apply: (notes: ReadNotes) => readSpecFile(ports, notes) })
    .pipe({
      name: 'texts bumped',
      apply: (texts: ReadTexts): BumpedTexts => ({ spec: texts.spec, specFile: bumpSpecFile(texts), index: bumpIndex(texts), summary: bumpSummary(texts) }),
    })
    .pipe({ name: 'texts written', apply: (bumped: BumpedTexts) => writeTexts(ports, bumped) });
}
