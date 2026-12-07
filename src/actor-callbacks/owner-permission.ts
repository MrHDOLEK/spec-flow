import { createHash } from 'node:crypto';
import type { ActorRole } from '../core/process-engine/values/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import type { PermissionOutcome, PromptQueue } from '../owner-prompts/prompt-queue.ts';
import type { Suspension } from '../run-stops/named-stops.ts';

export type PermissionAsker = Pick<PromptQueue, 'askPermission'>;

export const ASK_THROUGH_ASK_OWNER = 'Ask through ask_owner, after the question is in ## Clarify';
export const ASK_IN_RESULT = 'Your step asks the owner nothing. Put the question in your result: the one who started you asks the owner.';
export const ASK_AT_CLOSE_STOPPED = 'Close asks the owner nothing. Stop with close-stopped and name what the owner decides in the line.';
export const ASK_IN_ENTRY = 'The post-mortem asks the owner nothing. Propose it as an action in your entry: the run asks each action at postmortem-actions.';

export const ASK_REFUSALS: Record<ActorRole, string> = {
  actor: ASK_THROUGH_ASK_OWNER,
  critic: ASK_IN_RESULT,
  slice: ASK_IN_RESULT,
  close: ASK_AT_CLOSE_STOPPED,
  postmortem: ASK_IN_ENTRY,
};

const SHOWN_INPUT = 120;

export interface PermissionGateRun {
  readonly queue: PermissionAsker;
  readonly redactor: Redactor;
  noteLog(noteActor: string, line: string): Promise<void>;
  suspend(noteActor: string, suspension: Suspension): Promise<void>;
  takeGrant(sessionId: string, inputHash: string): boolean;
}

export type OwnerAsk = {
  run: PermissionGateRun;
  owner: string;
  noteActor: string;
  sessionId: () => string;
};

export type OwnerAnswer = PermissionOutcome | { kind: 'granted' };

export function inputHash(input: Record<string, unknown>): string {
  const { description: _description, ...hashed } = input;
  return createHash('sha256').update(JSON.stringify(hashed)).digest('hex').slice(0, 12);
}

function shownText(text: string, redactor: Redactor): string {
  return redactor.redact(text).replace(/\s+/g, ' ').trim().slice(0, SHOWN_INPUT);
}

export function inputText(input: Record<string, unknown>, redactor: Redactor): string {
  const named = [input.command, input.file_path, input.url, input.pattern].find((value) => typeof value === 'string');
  return shownText(typeof named === 'string' ? named : JSON.stringify(input), redactor);
}

export function permissionDetail(tool: string, input: Record<string, unknown>, sessionId: string, redactor: Redactor): string {
  return `${tool}: ${inputText(input, redactor)} (input ${inputHash(input)}, session ${sessionId})`;
}

export async function askOwnerPermission(ask: OwnerAsk, tool: string, input: Record<string, unknown>, title: string): Promise<OwnerAnswer> {
  const sessionId = ask.sessionId();
  const hash = inputHash(input);
  if (ask.run.takeGrant(sessionId, hash)) return { kind: 'granted' };
  const { redactor } = ask.run;
  const detail = permissionDetail(tool, input, sessionId, redactor);
  await ask.run.noteLog(ask.noteActor, `permission asked: ${detail}`);
  const outcome = await ask.run.queue.askPermission(
    { owner: ask.owner, sessionId },
    { tool, inputText: inputText(input, redactor), inputHash: hash, title: redactor.redact(title) },
  );
  if (outcome.kind === 'allow') await ask.run.noteLog(ask.noteActor, `owner allowed ${hash}`);
  if (outcome.kind === 'deny') await ask.run.noteLog(ask.noteActor, `owner denied ${hash}`);
  if (outcome.kind === 'withdrawn') await ask.run.noteLog(ask.noteActor, `permission withdrawn ${hash}: the owner interrupted`);
  if (outcome.kind === 'away') await ask.run.suspend(ask.noteActor, { stop: 'permission-prompt', detail });
  return outcome;
}
