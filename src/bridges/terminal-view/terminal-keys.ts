import { matchesKey } from '@earendil-works/pi-tui';

export type KeyPlace = {
  hangUp(): void;
  switchMode(): void;
  menuOpen(): boolean;
  escapeDialog(): boolean;
  dialogIdle(): boolean;
  working(): readonly string[];
  interrupt(working: readonly string[]): void;
};

export type TakenKey = { consume: true } | undefined;

const TAKEN: TakenKey = { consume: true };

function escapeKey(place: KeyPlace): TakenKey {
  if (place.menuOpen()) return undefined;
  if (place.escapeDialog()) return TAKEN;
  const working = place.working();
  if (!place.dialogIdle() || working.length === 0) return undefined;
  place.interrupt(working);
  return TAKEN;
}

export function terminalKeys(place: KeyPlace): (data: string) => TakenKey {
  return (data) => {
    if (matchesKey(data, 'ctrl+c')) {
      place.hangUp();
      return TAKEN;
    }
    if (matchesKey(data, 'shift+tab')) {
      place.switchMode();
      return TAKEN;
    }
    return matchesKey(data, 'escape') ? escapeKey(place) : undefined;
  };
}
