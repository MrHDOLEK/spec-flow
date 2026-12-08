import { createHash } from 'node:crypto';
import { HumanGate } from '../core/process-engine/operators/index.ts';
import { type ActorRole, ENGINE_PATH, type OperatorFlags, shownInput } from '../core/process-engine/values/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import type { PermissionOutcome, PromptOwner, PromptQueue, ShownPermission } from '../owner-prompts/prompt-queue.ts';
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

export interface PermissionGateRun {
  readonly queue: PermissionAsker;
  readonly redactor: Redactor;
  readonly operators: OperatorFlags;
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

export function inputText(input: Record<string, unknown>, redactor: Redactor): string {
  return shownInput(input, redactor);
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
  const shown = { tool, inputText: inputText(input, redactor), inputHash: hash, title: redactor.redact(title) };
  if (ask.run.operators.humanGate === ENGINE_PATH) return permissionGate(ask, { owner: ask.owner, sessionId }, shown, detail);
  const outcome = await ask.run.queue.askPermission({ owner: ask.owner, sessionId }, shown);
  await outcomeLogged(ask, hash, outcome);
  if (outcome.kind === 'away') await ask.run.suspend(ask.noteActor, { stop: 'permission-prompt', detail });
  return outcome;
}

function permissionGate(ask: OwnerAsk, asker: PromptOwner, shown: ShownPermission, detail: string): Promise<OwnerAnswer> {
  return new HumanGate<PermissionOutcome, OwnerAnswer, PermissionOutcome>('turn-permission', {
    ask: async () => {
      const outcome = await ask.run.queue.askPermission(asker, shown);
      return outcome.kind === 'away' ? { kind: 'away', waiting: outcome } : { kind: 'answered', answer: outcome };
    },
    hold: () => ask.run.suspend(ask.noteActor, { stop: 'permission-prompt', detail }),
    held: async (outcome) => outcome,
    passed: async (outcome) => {
      await outcomeLogged(ask, shown.inputHash, outcome);
      return outcome;
    },
  }).pass();
}

async function outcomeLogged(ask: OwnerAsk, hash: string, outcome: PermissionOutcome): Promise<void> {
  if (outcome.kind === 'allow') await ask.run.noteLog(ask.noteActor, `owner allowed ${hash}`);
  if (outcome.kind === 'deny') await ask.run.noteLog(ask.noteActor, `owner denied ${hash}`);
  if (outcome.kind === 'withdrawn') await ask.run.noteLog(ask.noteActor, `permission withdrawn ${hash}: the owner interrupted`);
}
