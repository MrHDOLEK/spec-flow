export type SequenceItem<State> = {
  readonly name: string;
  readonly pivot?: boolean;
  readonly retry?: number;
  isDone(state: State): Promise<boolean>;
  act(state: State): Promise<State>;
  readBack(state: State): Promise<string | undefined>;
  undo?(state: State): Promise<void>;
};

export type ItemMark = { readonly item: string; readonly mark: 'done' | 'undone' };

export type SequenceRefusal = { readonly item: string; readonly reason: string };

type Written<State> = { readonly item: SequenceItem<State>; readonly state: State };

type Tried<State> = { readonly state: State; readonly refusal: string | undefined };

type Marker<State> = (mark: ItemMark, state: State) => Promise<void>;

async function tried<State>(item: SequenceItem<State>, state: State, tries: number): Promise<Tried<State>> {
  let last: Tried<State> = { state, refusal: undefined };
  for (let left = tries; left > 0; left -= 1) {
    const next = await item.act(state);
    last = { state: next, refusal: await item.readBack(next) };
    if (last.refusal === undefined) return last;
  }
  return last;
}

async function undone<State>(written: readonly Written<State>[], after: Marker<State>): Promise<void> {
  for (const { item, state } of [...written].reverse()) {
    await item.undo?.(state);
    await after({ item: item.name, mark: 'undone' }, state);
  }
}

export async function inSequence<State>(
  items: readonly SequenceItem<State>[],
  first: State,
  after: Marker<State>,
  onRefusal: (refusal: SequenceRefusal) => Promise<void>,
): Promise<boolean> {
  const written: Written<State>[] = [];
  let reached = first;
  let pivotPassed = false;
  for (const item of items) {
    if (!(await item.isDone(reached))) {
      const tries = pivotPassed ? 1 + (item.retry ?? 0) : 1;
      const outcome = await tried(item, reached, tries);
      if (outcome.refusal !== undefined) {
        if (!pivotPassed) await undone([...written, { item, state: outcome.state }], after);
        await onRefusal({ item: item.name, reason: outcome.refusal });
        return false;
      }
      reached = outcome.state;
      await after({ item: item.name, mark: 'done' }, reached);
    }
    written.push({ item, state: reached });
    pivotPassed ||= item.pivot === true;
  }
  return true;
}
