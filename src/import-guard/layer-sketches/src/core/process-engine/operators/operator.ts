import type { Describable } from '../descriptions/index.ts';
import type { StepEnd, StepKind } from '../values/index.ts';
import type { StepScope } from './step-scope.ts';

export interface Operator extends Describable {
  run(scope: StepScope<unknown>, signal: AbortSignal): Promise<StepEnd>;
}

export interface OperatorFactory<Settings> {
  readonly kind: StepKind;
  make(settings: Settings, children: readonly Operator[]): Operator;
}
