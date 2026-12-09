import type { RowStatus } from './row-status.ts';

export type OpeningRefusal =
  | { readonly kind: 'held' }
  | { readonly kind: 'resumable'; readonly status: RowStatus }
  | { readonly kind: 'nothing-to-resume' }
  | { readonly kind: 'another-started' }
  | { readonly kind: 'guard'; readonly reason: string };
