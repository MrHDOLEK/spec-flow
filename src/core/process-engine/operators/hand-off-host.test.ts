import { describe, expect, it } from 'vitest';
import { RecordingTurnHost } from '../io/agent-runner.fixture.ts';
import { type MeterEvent, WRITE_HAND_OFF } from '../values/index.ts';
import { HandOffGuard, handOffMarkingHost } from './index.ts';

const AT_LIMIT: MeterEvent = { at: new Date(0), agentKey: 'writer', stage: 'writer', usedTokens: 161_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true };

function dueGuard(): HandOffGuard {
  const guard = new HandOffGuard({ name: 'writer', tools: new Set([WRITE_HAND_OFF]), graceCalls: 0, start: 'first', raiser: { raise: () => undefined } });
  guard.metered(AT_LIMIT);
  guard.message();
  return guard;
}

function refusingTurnHost(): RecordingTurnHost {
  return Object.assign(new RecordingTurnHost(), { handOff: async () => 'refused: the hand-off is empty.' });
}

describe('hand-off host', () => {
  it.each([
    ['an accepted', new RecordingTurnHost(), true],
    ['a refused', refusingTurnHost(), false],
  ])('context hand-off: %s write_hand_off through the host sets whether the hand-off is written', async (_case, host, written) => {
    const guard = dueGuard();
    const marking = handOffMarkingHost(host, guard);

    await marking.handOff('The findings.');

    expect(guard.ending()).toEqual({ kind: 'hand-off', name: 'writer', written, next: 'ask' });
  });
});
