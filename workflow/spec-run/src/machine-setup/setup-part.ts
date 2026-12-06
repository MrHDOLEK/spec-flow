import type { MachineContext } from './machine-context.ts';

export type PartState = { ok: boolean; text: string };

export type SetupPart = {
  name: string;
  check(context: MachineContext): PartState;
  install?(context: MachineContext, found: PartState): PartState;
};

export function done(text: string): PartState {
  return { ok: true, text };
}

export function wanting(text: string): PartState {
  return { ok: false, text };
}
