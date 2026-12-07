import type { Describable } from '../descriptions/index.ts';
import type { FactKey, GuardFacts, GuardMoment, GuardPoint, GuardVerdict } from '../values/index.ts';

export interface Guard<Subject, Place> extends Describable {
  readonly name: string;
  readonly at: GuardPoint;
  readonly steps: readonly string[] | 'every';
  readonly needs: readonly FactKey<unknown>[];
  check(subject: Subject, facts: GuardFacts, at: GuardMoment<Place>): Promise<GuardVerdict>;
}
