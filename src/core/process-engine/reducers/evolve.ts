import type { Sequences, StateEvent } from '../values/index.ts';
import { sequencesAfter } from './sequence-progress.ts';

type Entries = Readonly<Record<string, unknown>>;

function fieldOf(state: object, field: PropertyKey): unknown {
  return (state as Readonly<Record<PropertyKey, unknown>>)[field];
}

function withField<State>(state: State, field: PropertyKey, value: unknown): State {
  return { ...state, [field]: value };
}

function entriesOf(state: object, field: PropertyKey): Entries {
  return (fieldOf(state, field) ?? {}) as Entries;
}

function elementsOf(state: object, field: PropertyKey): readonly unknown[] {
  return (fieldOf(state, field) ?? []) as readonly unknown[];
}

function sameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every((key) => sameData(fieldOf(left, key), fieldOf(right, key)));
}

function withoutFirst(elements: readonly unknown[], element: unknown): unknown[] {
  const at = elements.findIndex((candidate) => sameData(candidate, element));
  return at < 0 ? [...elements] : [...elements.slice(0, at), ...elements.slice(at + 1)];
}

function changedEntry(entries: Entries, key: string, changes: object): Entries | undefined {
  const entry = entries[key];
  return entry === undefined ? undefined : { ...entries, [key]: { ...(entry as object), ...changes } };
}

export function evolve<State extends object>(state: State, event: StateEvent<State>): State {
  switch (event.kind) {
    case 'fields-set':
      return { ...state, ...event.fields };
    case 'entry-set':
      return withField(state, event.field, { ...entriesOf(state, event.field), [event.key]: event.entry });
    case 'entry-changed': {
      const changed = changedEntry(entriesOf(state, event.field), event.key, event.changes);
      return changed === undefined ? state : withField(state, event.field, changed);
    }
    case 'entry-dropped':
      return withField(state, event.field, Object.fromEntries(Object.entries(entriesOf(state, event.field)).filter(([key]) => key !== event.key)));
    case 'element-added':
      return withField(state, event.field, [...elementsOf(state, event.field), event.element]);
    case 'element-removed':
      return withField(state, event.field, withoutFirst(elementsOf(state, event.field), event.element));
    case 'item-done':
    case 'item-undone':
    case 'facts-read':
      return withField(state, 'sequences', sequencesAfter(fieldOf(state, 'sequences') as Sequences | undefined, event));
  }
}
