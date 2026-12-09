import type { HumanChannel } from '../../../core/process-engine/io/index.ts';
import { SystemClock } from '../../../lib/clock/index.ts';
import { SecretRedactor } from '../../../lib/secret-redaction/index.ts';
import type { PermissionGateRun } from '../io/index.ts';
import { suspendLine, type Suspension } from '../values/index.ts';
import { PromptQueue } from './prompt-queue.ts';

export type CallbackRun = PermissionGateRun & { queue: PromptQueue; redactor: SecretRedactor; lines: string[]; grants: Set<string>; first(): Suspension | undefined };

export function ownerTerminal(answer: 'allow' | 'deny' | 'never'): HumanChannel {
  return {
    present: true,
    close: () => {},
    choose: () => new Promise(() => {}),
    allowOrDeny: (_permission, _minutes, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        if (answer !== 'never') resolve(answer);
      }),
  };
}

export function callbackRun(answer: 'allow' | 'deny' | 'never', permissionMinutes = 10): CallbackRun {
  const lines: string[] = [];
  const grants = new Set<string>();
  let first: Suspension | undefined;
  return {
    queue: new PromptQueue({ terminal: ownerTerminal(answer), clock: new SystemClock(), permissionMinutes }),
    redactor: new SecretRedactor(),
    lines,
    grants,
    first: () => first,
    async noteLog(noteActor, line) {
      lines.push(`${noteActor}: ${line}`);
    },
    async suspend(noteActor, suspension) {
      if (first) return;
      first = suspension;
      lines.push(`${noteActor}: ${suspendLine(suspension)}`);
    },
    takeGrant(sessionId, hash) {
      return grants.delete(`${sessionId} ${hash}`);
    },
  };
}
