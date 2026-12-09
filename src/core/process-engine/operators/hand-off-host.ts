import type { TurnHost } from '../io/index.ts';
import type { HandOffGuard } from './hand-off-guard.ts';
import { HAND_OFF_ACCEPTED } from './hand-off-writing.ts';

export async function handedOff(guard: Pick<HandOffGuard, 'wrote'> | undefined, write: () => Promise<string>): Promise<string> {
  const reply = await write();
  if (reply === HAND_OFF_ACCEPTED) guard?.wrote();
  return reply;
}

export function handOffMarkingHost(host: TurnHost, guard: Pick<HandOffGuard, 'wrote'>): TurnHost {
  return {
    sessionStarted: (session) => host.sessionStarted(session),
    appendClaimed: (document, line) => host.appendClaimed(document, line),
    askHuman: (questions) => host.askHuman(questions),
    stopRequested: (stop, line, entry) => host.stopRequested(stop, line, entry),
    decideCall: (call) => host.decideCall(call),
    handOff: (text) => handedOff(guard, () => host.handOff(text)),
  };
}
