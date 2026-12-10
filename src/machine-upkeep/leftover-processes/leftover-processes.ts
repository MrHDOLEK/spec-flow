import type { LiveExecutions } from '#engine/io';
import type { RecordedChild, RecordedChildren } from './recorded-children.port.ts';

export type LeftoverStops = { readonly stopped: readonly RecordedChild[]; readonly left: readonly RecordedChild[] };

async function withDeadOwner(children: RecordedChildren): Promise<RecordedChild[]> {
  const orphans: RecordedChild[] = [];
  for (const child of await children.list()) if (!(await children.ownerAlive(child.owner))) orphans.push(child);
  return orphans;
}

export async function leftoverChildren(children: RecordedChildren, live: LiveExecutions): Promise<RecordedChild[]> {
  const orphans = await withDeadOwner(children);
  if (orphans.length === 0) return [];
  const held = new Set(await live.keys());
  return orphans.filter((child) => child.key === undefined || !held.has(child.key));
}

export async function stopLeftovers(children: RecordedChildren, found: readonly RecordedChild[]): Promise<LeftoverStops> {
  const stopped: RecordedChild[] = [];
  const left: RecordedChild[] = [];
  for (const child of found) (await children.stop(child) ? stopped : left).push(child);
  return { stopped, left };
}
