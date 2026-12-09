import type { HostedRow } from '../../core/process-engine/values/index.ts';
import { type HostedScopes, ServedExecutions, type ServedExecutionsOptions, type StoredRow } from '../../core/process-engine/runtime/index.ts';
import type { EngineResult } from '../../core/process-engine/api/index.ts';

export type HostedWorkflows<Scope extends object = object, Parts = unknown> = ServedExecutions<Scope, Parts, EngineResult>;

export const NONE_OPEN = 'no run of this spec is open in the server';

export type HostedWorkflowsOptions<Scope, Parts> = Omit<ServedExecutionsOptions<NoInfer<Scope>, Parts>, 'noneOpen' | 'scopes'> & { readonly scopes: HostedScopes<Scope> };

export function hostedWorkflows<Scope extends object, Parts>(options: HostedWorkflowsOptions<Scope, Parts>): HostedWorkflows<Scope, Parts> {
  return new ServedExecutions({ ...options, noneOpen: NONE_OPEN });
}

export type StoredExecutions<Stored> = {
  every(): Promise<readonly Stored[]>;
  rowOf(stored: Stored): StoredRow;
};

export async function storedRows<Stored>(served: HostedWorkflows, stored: StoredExecutions<Stored>): Promise<HostedRow[]> {
  const latest = new Map<string, StoredRow>();
  for (const each of await stored.every()) {
    const row = stored.rowOf(each);
    latest.set(row.subject, row);
  }
  return [...latest.values()].map((row) => served.rowOf(row));
}
