import type { Describable } from '../descriptions/index.ts';
import type { CallVerdict, LaunchLevel, MachineFacts, ModeName, ToolCall } from '../values/index.ts';

export interface PermissionMode extends Describable {
  readonly name: ModeName;
  readonly rank: number;
  readonly launch: LaunchLevel;
  readonly userLayerOnly: boolean;
  narrow(call: ToolCall, verdict: CallVerdict): CallVerdict;
  refusal(machine: MachineFacts): string | undefined;
}

export function modeNamed(modes: readonly PermissionMode[], name: ModeName): PermissionMode | undefined {
  return modes.find((mode) => mode.name === name);
}

export function unknownMode(lists: { readonly name: string; readonly permissions: readonly PermissionMode[] }, name: ModeName): string {
  return `${name} is no permission mode of ${lists.name}: use one of ${lists.permissions.map((mode) => mode.name).join(', ')}`;
}

export function modesByRank(modes: readonly PermissionMode[]): readonly PermissionMode[] {
  return [...modes].sort((left, right) => left.rank - right.rank);
}

export function nextMode(modes: readonly PermissionMode[], current: ModeName, highest: ModeName, machine: MachineFacts): ModeName {
  const ranked = modesByRank(modes);
  const lowest = ranked[0];
  if (lowest === undefined) return current;
  const next = ranked[ranked.findIndex((mode) => mode.name === current) + 1];
  const ceiling = modeNamed(modes, highest)?.rank ?? lowest.rank;
  if (next === undefined || next.rank > ceiling || next.refusal(machine) !== undefined) return lowest.name;
  return next.name;
}
