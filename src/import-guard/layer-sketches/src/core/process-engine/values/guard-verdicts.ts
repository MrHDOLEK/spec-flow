import type { HumanRequestDraft } from './human-requests.ts';

export type GuardPoint = 'before-execution' | 'before-step' | 'before-turn';

export type GuardVerdict =
  | { readonly kind: 'pass' }
  | { readonly kind: 'refuse'; readonly reason: string }
  | { readonly kind: 'stop'; readonly stop: string; readonly detail: string }
  | { readonly kind: 'ask'; readonly request: HumanRequestDraft };

export type FactKey<T> = { readonly name: string; readonly parse: (raw: unknown) => T };

export type GuardFacts = { readonly read: <T>(key: FactKey<T>) => T };

export type GuardMoment<Place> = { readonly point: GuardPoint; readonly step: string | undefined; readonly place: Place };
