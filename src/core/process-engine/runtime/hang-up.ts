import type { Clock } from '../../../lib/clock/index.ts';

export type HangupSignal = 'SIGHUP' | 'SIGTERM' | 'SIGINT';

export type HangupCause = HangupSignal | 'cancel';

export type ExecutionHangup = (cause: HangupCause) => Promise<void>;

export const EXIT_WITHIN_MS = 30_000;

export const SHUTDOWN_LIMIT_MS = 5000;

const STEPS_WITHIN_MS = EXIT_WITHIN_MS - SHUTDOWN_LIMIT_MS;

export type HangupOutcome = { status: 'suspended' | 'interrupted'; stop: string };

export type HangupExit = (code: number) => void;

export type HangupDecided = (outcome: HangupOutcome) => void;

export type WithdrawnRequests = { readonly stop: string };

export interface HangupSteps<Withdrawn extends WithdrawnRequests = WithdrawnRequests> {
  queue: { hangup(): Withdrawn | undefined };
  decided?: HangupDecided;
  endChildren(): Promise<void>;
  writeSuspend(withdrawn: Withdrawn): Promise<void>;
  writeInterrupted(cause: HangupCause): Promise<void>;
  exit: HangupExit;
  clock: Clock;
}

function exitAtDeadline(clock: Clock, exit: HangupExit, code: number): AbortController {
  const deadline = new AbortController();
  clock.after(STEPS_WITHIN_MS, deadline.signal).then(
    () => exit(code),
    () => {},
  );
  return deadline;
}

export function hangupHandler<Withdrawn extends WithdrawnRequests>(steps: HangupSteps<Withdrawn>): ExecutionHangup {
  let started = false;
  return async (cause) => {
    if (started) return;
    started = true;
    const deadline = exitAtDeadline(steps.clock, steps.exit, 1);
    try {
      const withdrawn = steps.queue.hangup();
      steps.decided?.(withdrawn ? { status: 'suspended', stop: withdrawn.stop } : { status: 'interrupted', stop: cause });
      await steps.endChildren();
      if (withdrawn) await steps.writeSuspend(withdrawn);
      else await steps.writeInterrupted(cause);
    } finally {
      deadline.abort();
      steps.exit(1);
    }
  };
}

export function serveHangup(hangups: () => ExecutionHangup[], exit: HangupExit, clock: Clock): (signal: HangupSignal) => Promise<void> {
  let started = false;
  return async (signal) => {
    if (started) return;
    started = true;
    const deadline = exitAtDeadline(clock, exit, 1);
    try {
      await Promise.allSettled(hangups().map((hangup) => hangup(signal)));
    } finally {
      deadline.abort();
      exit(0);
    }
  };
}
