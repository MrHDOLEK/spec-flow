import type { ActorRole } from '../flow-contracts/actor-server.ts';
import type { MeterEvent } from '../flow-contracts/context-meter.ts';
import { ContextMeter } from '../context-meter/context-meter.ts';
import type { ModelWindows } from '../context-meter/model-windows.ts';
import { type ContextLimitEnd, HandOffGuard, type SessionStart } from '../context-hand-off/hand-off-guard.ts';
import { handOffName } from '../context-hand-off/hand-off-note.ts';

export type ContextLimitPlace = {
  limitTokens: number;
  windowTokens: number;
  graceCalls: number;
  windows: (account: string) => ModelWindows;
};

export type LimitedStep = { owner: string; noteActor: string; role: ActorRole; contextStart?: SessionStart | undefined };

export type LimitedRun = {
  readonly contextLimit?: ContextLimitPlace | undefined;
  observeMeter?(event: MeterEvent): void;
};

export type LaunchLimit = { meter: ContextMeter; guard: HandOffGuard; ending(): ContextLimitEnd };

const NO_LIMIT_END: ContextLimitEnd = { kind: 'none' };

export function launchLimit(run: LimitedRun, step: LimitedStep, model: { account: string; model?: string | undefined }, endStep: () => void): LaunchLimit | undefined {
  const place = run.contextLimit;
  if (place === undefined) return undefined;
  const start = step.contextStart ?? 'first';
  const raised: { meter?: ContextMeter } = {};
  const guard = new HandOffGuard({
    name: handOffName(step),
    graceCalls: place.graceCalls,
    start,
    raiser: { raise: () => raised.meter?.raise() },
  });
  const meter = new ContextMeter({
    owner: step.owner,
    actor: step.noteActor,
    slice: step.role === 'slice' ? step.owner : undefined,
    model: model.model,
    limitTokens: place.limitTokens,
    windowTokens: place.windowTokens,
    windows: place.windows(model.account),
    raised: start === 'go-on',
    sink: (event) => {
      run.observeMeter?.(event);
      if (guard.metered(event) === 'end-step') endStep();
    },
  });
  raised.meter = meter;
  return { meter, guard, ending: () => guard.ending() };
}

export function limitEnding(limit: LaunchLimit | undefined): ContextLimitEnd {
  return limit?.ending() ?? NO_LIMIT_END;
}
