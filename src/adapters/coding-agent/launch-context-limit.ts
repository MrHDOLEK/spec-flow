import type { TurnRole, ContextLimitEnd, MeterEvent, MeterReading, SessionStart } from '../../core/process-engine/values/index.ts';
import type { ModelWindows } from '../../core/process-engine/io/index.ts';
import { ContextMeter, HandOffGuard } from '../../core/process-engine/operators/index.ts';
import { HAND_OFF_TOOLS, handOffName } from '../../processes/spec-flow/values/index.ts';

export type ContextLimitPlace = {
  limitTokens: number;
  windowTokens: number;
  graceCalls: number;
  windows: (account: string) => ModelWindows;
};

export type LimitedStep = { owner: string; noteActor: string; role: TurnRole; contextStart?: SessionStart | undefined };

export type LimitedRun = {
  readonly contextLimit?: ContextLimitPlace | undefined;
  observeMeter?(event: MeterEvent): void;
};

export type LaunchLimit = { meter: ContextMeter; guard: HandOffGuard; ending(): ContextLimitEnd };

const NO_LIMIT_END: ContextLimitEnd = { kind: 'none' };

export type MeteredStep = Pick<LimitedStep, 'owner' | 'noteActor' | 'role'>;

export function meterEvent(step: MeteredStep, reading: MeterReading): MeterEvent {
  const { at, usedTokens, limitTokens, windowTokens, atLimit } = reading;
  const lane = step.role === 'slice' ? { lane: step.owner } : {};
  return { at, agentKey: step.owner, stage: step.noteActor, ...lane, usedTokens, limitTokens, windowTokens, atLimit };
}

export function launchLimit(run: LimitedRun, step: LimitedStep, model: { account: string; model?: string | undefined }, endStep: () => void): LaunchLimit | undefined {
  const place = run.contextLimit;
  if (place === undefined) return undefined;
  const start = step.contextStart ?? 'first';
  const raised: { meter?: ContextMeter } = {};
  const guard = new HandOffGuard({
    name: handOffName(step),
    tools: HAND_OFF_TOOLS,
    graceCalls: place.graceCalls,
    start,
    raiser: { raise: () => raised.meter?.raise() },
  });
  const meter = new ContextMeter({
    model: model.model,
    limitTokens: place.limitTokens,
    windowTokens: place.windowTokens,
    windows: place.windows(model.account),
    raised: start === 'go-on',
    now: () => new Date(),
    sink: (reading) => {
      const event = meterEvent(step, reading);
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
