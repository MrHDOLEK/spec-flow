import type { SequenceEvent } from './sequence-progress.ts';

type ListFields<State> = { [Field in keyof State]-?: State[Field] extends readonly unknown[] ? Field : never }[keyof State];

type EntryFields<State> = {
  [Field in keyof State]-?: State[Field] extends readonly unknown[] ? never : State[Field] extends Readonly<Record<string, unknown>> ? Field : never;
}[keyof State];

type EntryOf<State, Field extends keyof State> = NonNullable<State[Field]> extends Readonly<Record<string, infer Entry>> ? Entry : never;

type ElementOf<State, Field extends keyof State> = NonNullable<State[Field]> extends readonly (infer Element)[] ? Element : never;

type RecordEntryFields<State> = { [Field in EntryFields<State>]: EntryOf<State, Field> extends object ? Field : never }[EntryFields<State>];

export type FieldsSet<State> = { readonly kind: 'fields-set'; readonly fields: Partial<State> };

export type EntrySet<State> = {
  [Field in EntryFields<State>]: { readonly kind: 'entry-set'; readonly field: Field; readonly key: string; readonly entry: EntryOf<State, Field> };
}[EntryFields<State>];

export type EntryChanged<State> = {
  [Field in RecordEntryFields<State>]: {
    readonly kind: 'entry-changed';
    readonly field: Field;
    readonly key: string;
    readonly changes: Partial<EntryOf<State, Field>>;
  };
}[RecordEntryFields<State>];

export type EntryDropped<State> = { readonly kind: 'entry-dropped'; readonly field: EntryFields<State>; readonly key: string };

export type ElementAdded<State> = {
  [Field in ListFields<State>]: { readonly kind: 'element-added'; readonly field: Field; readonly element: ElementOf<State, Field> };
}[ListFields<State>];

export type ElementRemoved<State> = {
  [Field in ListFields<State>]: { readonly kind: 'element-removed'; readonly field: Field; readonly element: ElementOf<State, Field> };
}[ListFields<State>];

export type StateEvent<State> =
  | FieldsSet<State>
  | EntrySet<State>
  | EntryChanged<State>
  | EntryDropped<State>
  | ElementAdded<State>
  | ElementRemoved<State>
  | ('sequences' extends keyof State ? SequenceEvent : never);
