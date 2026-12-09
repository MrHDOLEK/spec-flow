import { type ExecutionHangup, type HangupDecided, type HangupExit, type HangupSteps, hangupHandler } from '../../../core/process-engine/runtime/index.ts';
import type { QueueSuspension, RunControl } from '../operators/index.ts';

export function runHangupSteps(control: RunControl, exit: HangupExit, decided?: HangupDecided): HangupSteps<QueueSuspension> {
  return {
    queue: control.promptQueue,
    ...(decided ? { decided } : {}),
    endChildren: () => control.hangUpChildren(),
    writeSuspend: (suspension) => control.writeHeldSuspend(suspension),
    writeInterrupted: (cause) => control.writeHungUp(cause),
    exit,
    clock: control.clock,
  };
}

export function runHangup(control: RunControl, exit: HangupExit, decided?: HangupDecided): ExecutionHangup {
  return hangupHandler(runHangupSteps(control, exit, decided));
}
