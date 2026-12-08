import { type LiveExecutions, liveExecutionsOver } from '../../core/process-engine/api/index.ts';
import { alive } from '../../lib/spawned-programs/index.ts';
import { LIVE_RUNS, type RunSnapshot, type RunStore } from '../../mastra/workflows/run-store.ts';

export function liveExecutions(store: RunStore): LiveExecutions {
  return liveExecutionsOver<RunSnapshot>({
    rows: { every: () => store.bySpec() },
    keyOf: (snapshot) => snapshot.specId,
    fields: (snapshot) => ({ id: snapshot.runId, status: snapshot.status, pid: snapshot.pid }),
    facts: { ownPid: process.pid, claimed: (id) => LIVE_RUNS.claimed(id), alive },
  });
}
