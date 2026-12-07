import { readFileSync } from 'node:fs';
import type { LineRecorder } from '../core/process-engine/storage/index.ts';
import type { FlowContext } from '../flow-record/flow-context.ts';
import { LOG_MARKER, noteLog, notePath, sectionLine, setSection } from '../flow-record/notes.ts';
import { sectionLines } from '../flow-record/note-format.ts';
import { refuseFaultyLine } from '../flow-record/note-lint.ts';
import { fieldOf, linesOf } from '../flow-record/spec-file.ts';
import { type Spec, hook } from '../flow-record/spec-resolution.ts';
import { summaryPath } from '../flow-record/spec-progress.ts';
import { CONSTRAINTS_LINE } from '../flow-record/summary-parts.ts';
import { notFound } from '../vault-client/guarded-vault.ts';
import { sectionRefusal, summaryRefusal, textRefusal } from './text-rules.ts';
import { errorText } from '../lib/error-text/index.ts';

export async function answered(work: () => Promise<string>): Promise<string> {
  try {
    return await work();
  } catch (error) {
    return `refused: ${errorText(error)}`;
  }
}

export function specContextText(flow: FlowContext, spec: Spec, scope: string[]): string {
  const text = readFileSync(spec.path, 'utf8');
  const dedicated = linesOf(text).includes('worktree: dedicated') ? ' (dedicated)' : '';
  return [
    `id: ${spec.id}`,
    `title: ${spec.title}`,
    `name: ${spec.name}`,
    `spec: ${spec.path}`,
    `ticket folder: ${spec.ticketFolder}`,
    `mode: ${spec.mode}`,
    `auto: ${spec.auto ? 'on' : 'off'}`,
    `step: ${fieldOf(text, 'step')}`,
    `status: ${fieldOf(text, 'status')}`,
    `branch: ${fieldOf(text, 'branch')}`,
    `worktree: ${flow.place.repo}${dedicated}`,
    ...scope,
    'hook:',
    hook(flow.place.specRoot),
  ].join('\n');
}

export async function noteReadText(flow: FlowContext, spec: Spec, actor: string): Promise<string> {
  const path = notePath(spec.ticketFolder, actor);
  const first = await flow.vault.run('read', { path });
  if (notFound(first)) return first;
  return flow.vault.read(path, LOG_MARKER);
}

export async function setSectionText(
  flow: FlowContext,
  spec: Spec,
  actor: string,
  section: string,
  body: string,
): Promise<string> {
  const refusal = sectionRefusal(actor, section) ?? textRefusal(body, 'body');
  if (refusal) return refusal;
  await setSection(flow, notePath(spec.ticketFolder, actor), section, body);
  return 'ok';
}

export async function sectionLineText(
  flow: FlowContext,
  spec: Spec,
  actor: string,
  section: string,
  text: string,
): Promise<string> {
  const refusal = sectionRefusal(actor, section) ?? textRefusal(text, 'line');
  if (refusal) return refusal;
  refuseFaultyLine(section, text);
  await sectionLine(flow, notePath(spec.ticketFolder, actor), section, text);
  return 'ok';
}

export type LoggedLine = { note: string; line: string };

export async function noteLogLine(
  flow: FlowContext,
  spec: Spec,
  actor: string,
  text: string,
  recorder: LineRecorder = async () => {},
): Promise<LoggedLine | string> {
  const refusal = sectionRefusal(actor, 'Work') ?? textRefusal(text, 'line');
  if (refusal) return refusal;
  refuseFaultyLine('Log', text);
  const note = notePath(spec.ticketFolder, actor);
  return { note, line: await noteLog(flow, note, text, recorder) };
}

async function constraintsBody(flow: FlowContext, spec: Spec, body: string): Promise<string> {
  const summary = await flow.vault.read(summaryPath(spec), /^## What$/m);
  const what = sectionLines(summary, 'What');
  const cut = what.findIndex((line) => line.startsWith(CONSTRAINTS_LINE));
  const kept = (cut < 0 ? what : what.slice(0, cut)).join('\n').trim();
  return [...(kept ? [kept, ''] : []), CONSTRAINTS_LINE, '', body.replace(/\n+$/, '')].join('\n');
}

export async function summarySectionText(
  flow: FlowContext,
  spec: Spec,
  owner: string | undefined,
  section: string,
  body: string,
): Promise<string> {
  const refusal = summaryRefusal(owner, section) ?? textRefusal(body, 'body');
  if (refusal) return refusal;
  const written = owner === 'researcher' ? await constraintsBody(flow, spec, body) : body;
  await setSection(flow, summaryPath(spec), section, written);
  return 'ok';
}
