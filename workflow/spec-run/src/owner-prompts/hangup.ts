import type { PromptQueue, QueueSuspension } from './prompt-queue.ts';

export const HANGUP_SIGNALS = ['SIGHUP', 'SIGTERM', 'SIGINT'] as const;

export type HangupSignal = (typeof HANGUP_SIGNALS)[number];

export type HangupCause = HangupSignal | 'cancel';

export type RunHangup = (cause: HangupCause) => Promise<void>;

export const EXIT_WITHIN_MS = 30_000;

export const SHUTDOWN_LIMIT_MS = 5000;

const STEPS_WITHIN_MS = EXIT_WITHIN_MS - SHUTDOWN_LIMIT_MS;

export type HangupOutcome = { status: 'suspended' | 'interrupted'; stop: string };

export type HangupExit = (code: number) => void;

export type HangupDecided = (outcome: HangupOutcome) => void;

export interface HangupSteps {
  queue: PromptQueue;
  decided?: HangupDecided;
  endChildren(): Promise<void>;
  writeSuspend(suspension: QueueSuspension): Promise<void>;
  writeInterrupted(cause: HangupCause): Promise<void>;
  exit: HangupExit;
}

export function hangupHandler(steps: HangupSteps): RunHangup {
  let started = false;
  return async (cause) => {
    if (started) return;
    started = true;
    const deadline = setTimeout(() => steps.exit(1), STEPS_WITHIN_MS);
    try {
      const suspension = steps.queue.hangup();
      steps.decided?.(suspension ? { status: 'suspended', stop: suspension.stop } : { status: 'interrupted', stop: cause });
      await steps.endChildren();
      if (suspension) await steps.writeSuspend(suspension);
      else await steps.writeInterrupted(cause);
    } finally {
      clearTimeout(deadline);
      steps.exit(1);
    }
  };
}

export function installHangup(handler: (signal: HangupSignal) => Promise<void>): () => void {
  const listeners = HANGUP_SIGNALS.map((signal) => {
    const listener = () => void handler(signal);
    process.on(signal, listener);
    return { signal, listener };
  });
  return () => {
    for (const { signal, listener } of listeners) process.off(signal, listener);
  };
}

export function serveHangup(runs: () => RunHangup[], exit: (code: number) => void): (signal: HangupSignal) => Promise<void> {
  let started = false;
  return async (signal) => {
    if (started) return;
    started = true;
    const deadline = setTimeout(() => exit(1), STEPS_WITHIN_MS);
    deadline.unref?.();
    try {
      await Promise.allSettled(runs().map((hangup) => hangup(signal)));
    } finally {
      clearTimeout(deadline);
      exit(0);
    }
  };
}
