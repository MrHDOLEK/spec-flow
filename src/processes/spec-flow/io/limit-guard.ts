import { type BumpStatus, CRITIC_STARTED, extensionLine, finished, isActor, type LimitKind, limitReason, reopenedLine } from '../values/index.ts';
import { limitVerdict } from '../rules/index.ts';
import type { LimitRecord } from './spec-records.port.ts';

export type GuardResult = { kind: 'passed' } | { kind: 'limit'; limit: LimitKind; reason: string };

async function reopenActor(record: LimitRecord, actor: string, line: string): Promise<GuardResult> {
  if (!isActor(actor)) return { kind: 'passed' };
  const note = await record.noteText(actor);
  if (note === undefined || !finished(note)) return { kind: 'passed' };
  const verdict = limitVerdict(note, 'reentries');
  if (verdict.kind === 'reached') {
    return { kind: 'limit', limit: 'reentries', reason: limitReason(actor, 'reentries', verdict, line) };
  }
  await record.noteLog(actor, reopenedLine(line));
  return { kind: 'passed' };
}

export async function bumpActor(
  record: LimitRecord,
  step: string,
  status: BumpStatus,
  line: string,
): Promise<GuardResult> {
  if (status === 'doing') {
    const reopened = await reopenActor(record, step, line);
    if (reopened.kind === 'limit') {
      await record.bump(step, 'blocked', reopened.reason);
      return reopened;
    }
  }
  await record.bump(step, status, line);
  return { kind: 'passed' };
}

export async function checkLoop(
  record: LimitRecord,
  actor: string,
  kind: Exclude<LimitKind, 'reentries'>,
  name?: string,
): Promise<GuardResult> {
  const note = (await record.noteText(actor)) ?? '';
  const verdict = limitVerdict(note, kind, name);
  if (verdict.kind === 'reached') {
    const reason = limitReason(actor, kind, verdict, undefined, name);
    await record.bump(actor, 'blocked', reason);
    return { kind: 'limit', limit: kind, reason };
  }
  if (kind === 'critics') await record.noteLog(actor, CRITIC_STARTED);
  return { kind: 'passed' };
}

export async function extendLimit(
  record: LimitRecord,
  actor: string,
  kind: LimitKind,
  attempts: string,
): Promise<{ kind: 'extended'; line: string } | { kind: 'refused'; message: string }> {
  const extension = extensionLine(kind, attempts);
  if (extension.kind === 'refused') return extension;
  await record.noteLog(actor, extension.line);
  return { kind: 'extended', line: extension.line };
}
