import { type LiveExecutions, liveExecutionsOver } from '#engine/api';
import { type RunSnapshot, type RunStore, runFields } from '#processes/spec-flow/api';
import type { RunClaims } from './run-claims.ts';

export function liveExecutions(store: RunStore, claims: RunClaims): LiveExecutions {
  return liveExecutionsOver<RunSnapshot>({
    rows: store,
    keyOf: (snapshot) => snapshot.specId,
    fields: runFields,
    facts: claims.opening.statusFacts(),
  });
}
