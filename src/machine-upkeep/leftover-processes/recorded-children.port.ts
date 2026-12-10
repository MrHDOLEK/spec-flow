export type ChildOwner = { readonly pid: number; readonly started: string };

export type RecordedChild = { readonly record: string; readonly key?: string; readonly pid: number; readonly command: string; readonly owner: ChildOwner };

export interface RecordedChildren {
  list(): Promise<readonly RecordedChild[]>;
  ownerAlive(owner: ChildOwner): Promise<boolean>;
  stop(child: RecordedChild): Promise<boolean>;
}
