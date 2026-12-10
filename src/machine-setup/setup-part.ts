import type { MachineContext } from './machine-context.ts';

export type PartState = { ok: boolean; text: string };

export type SetupPart<Found extends PartState = PartState> = {
  name: string;
  check(context: MachineContext): Found;
  install?(context: MachineContext, found: Found): PartState;
};

export function done(text: string): PartState {
  return { ok: true, text };
}

export function wanting(text: string): PartState {
  return { ok: false, text };
}
