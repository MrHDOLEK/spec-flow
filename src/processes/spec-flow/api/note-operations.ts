import { notFound } from '../../../core/process-engine/io/index.ts';
import type { LineRecorder } from '../../../core/process-engine/storage/index.ts';
import { errorText } from '../../../lib/error-text/index.ts';
import type { SpecFlowPorts } from '../io/index.ts';
import { noteLog, sectionLine, setSection } from '../io/index.ts';
import {
  ANSWERED,
  CONSTRAINTS_LINE,
  CONSTRAINTS_WRITER,
  FlowFailure,
  LOG_MARKER,
  LOG_SECTION,
  WHAT_SECTION,
  WORK_SECTION,
  noSpecFile,
  notePath,
  refusedText,
  sectionLines,
  sectionRefusal,
  type Spec,
  specContextLines,
  summaryPath,
  summaryRefusal,
  textRefusal,
} from '../values/index.ts';

export async function answered(work: () => Promise<string>): Promise<string> {
  try {
    return await work();
  } catch (error) {
    return refusedText(errorText(error));
  }
}

export function specFileText(flow: SpecFlowPorts, spec: Spec): string {
  const text = flow.files.read(spec.path);
  if (text === undefined) throw new FlowFailure(noSpecFile(spec.path));
  return text;
}

export function specContextText(flow: SpecFlowPorts, spec: Spec, scope: readonly string[]): string {
  return specContextLines(spec, specFileText(flow, spec), flow.place.repo, scope, flow.specFiles.projectHook(flow.place.specRoot));
}

export async function noteReadText(flow: SpecFlowPorts, spec: Spec, actor: string): Promise<string> {
  const path = notePath(spec.ticketFolder, actor);
  const first = await flow.documents.run('read', { path });
  if (notFound(first)) return first;
  return flow.documents.read(path, LOG_MARKER);
}

export async function setSectionText(
  flow: SpecFlowPorts,
  spec: Spec,
  actor: string,
  section: string,
  body: string,
): Promise<string> {
  const refusal = sectionRefusal(actor, section) ?? textRefusal(body, 'body');
  if (refusal) return refusal;
  await setSection(flow, notePath(spec.ticketFolder, actor), section, body);
  return ANSWERED;
}

export async function sectionLineText(
  flow: SpecFlowPorts,
  spec: Spec,
  actor: string,
  section: string,
  text: string,
): Promise<string> {
  const refusal = sectionRefusal(actor, section) ?? textRefusal(text, 'line');
  if (refusal) return refusal;
  flow.noteRules.refuseFaultyLine(section, text);
  await sectionLine(flow, notePath(spec.ticketFolder, actor), section, text);
  return ANSWERED;
}

export type LoggedLine = { note: string; line: string };

export async function noteLogLine(
  flow: SpecFlowPorts,
  spec: Spec,
  actor: string,
  text: string,
  recorder: LineRecorder = async () => {},
): Promise<LoggedLine | string> {
  const refusal = sectionRefusal(actor, WORK_SECTION) ?? textRefusal(text, 'line');
  if (refusal) return refusal;
  flow.noteRules.refuseFaultyLine(LOG_SECTION, text);
  const note = notePath(spec.ticketFolder, actor);
  return { note, line: await noteLog(flow, note, text, recorder) };
}

async function constraintsBody(flow: SpecFlowPorts, spec: Spec, body: string): Promise<string> {
  const summary = await flow.documents.read(summaryPath(spec), /^## What$/m);
  const what = sectionLines(summary, WHAT_SECTION);
  const cut = what.findIndex((line) => line.startsWith(CONSTRAINTS_LINE));
  const kept = (cut < 0 ? what : what.slice(0, cut)).join('\n').trim();
  return [...(kept ? [kept, ''] : []), CONSTRAINTS_LINE, '', body.replace(/\n+$/, '')].join('\n');
}

export async function summarySectionText(
  flow: SpecFlowPorts,
  spec: Spec,
  owner: string | undefined,
  section: string,
  body: string,
): Promise<string> {
  const refusal = summaryRefusal(owner, section) ?? textRefusal(body, 'body');
  if (refusal) return refusal;
  const written = owner === CONSTRAINTS_WRITER ? await constraintsBody(flow, spec, body) : body;
  await setSection(flow, summaryPath(spec), section, written);
  return ANSWERED;
}
