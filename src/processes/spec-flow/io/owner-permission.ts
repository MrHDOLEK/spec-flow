import type { PermissionHost } from '../../../core/process-engine/io/index.ts';
import type { PermissionOutcome, ShownPermission } from '../../../core/process-engine/values/index.ts';
import type { Redactor } from '../../../lib/secret-redaction/index.ts';
import { permissionAnswerLine, permissionAskedLine, type PromptOwner, QUEUE_STOPS, type Suspension } from '../values/index.ts';

export type PermissionAsker = { askPermission(owner: PromptOwner, permission: ShownPermission): Promise<PermissionOutcome> };

export interface PermissionGateRun {
  readonly queue: PermissionAsker;
  readonly redactor: Redactor;
  noteLog(noteActor: string, line: string): Promise<void>;
  suspend(noteActor: string, suspension: Suspension): Promise<void>;
  takeGrant(sessionId: string, inputHash: string): boolean;
}

type OwnerAsk = {
  run: PermissionGateRun;
  owner: string;
  noteActor: string;
  sessionId: () => string;
};

export function ownerPermissionHost(ask: OwnerAsk): PermissionHost {
  const { run, owner, noteActor } = ask;
  return {
    redactor: run.redactor,
    sessionId: ask.sessionId,
    takeGrant: (sessionId, inputHash) => run.takeGrant(sessionId, inputHash),
    request: (shown, sessionId) => run.queue.askPermission({ owner, sessionId }, shown),
    asked: (detail) => run.noteLog(noteActor, permissionAskedLine(detail)),
    answered: async (inputHash, outcome) => {
      const line = permissionAnswerLine(inputHash, outcome);
      if (line !== undefined) await run.noteLog(noteActor, line);
    },
    hold: (detail) => run.suspend(noteActor, { stop: QUEUE_STOPS.permission, detail }),
  };
}
