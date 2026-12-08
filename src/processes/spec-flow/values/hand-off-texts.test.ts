import { describe, expect, it } from 'vitest';
import type { ActorRole, ContextLimitEnd } from '../../../core/process-engine/values/index.ts';
import { CRITIC_RESTARTED } from './hand-off-lines.ts';
import { contextLimitLine, handOffName, handOffQuestion } from './hand-off-texts.ts';

describe('hand-off texts', () => {
  it.each<[ActorRole, string, string | undefined]>([
    ['slice', 'S1', 'S1'],
    ['actor', 'analyst', 'analyst'],
    ['critic', 'analyst-critic', undefined],
  ])('a %s step owned by %s hands off under the name %s', (role, owner, name) => {
    const handedOff = handOffName({ role, owner });

    expect(handedOff).toBe(name);
  });

  it.each([true, false])('the hand-off question, hand-off written %s, offers a fresh session or going on and recommends the fresh one', (written) => {
    const question = handOffQuestion('analyst', written);

    expect(question).toMatchObject({ id: 'context-hand-off', kind: 'context-hand-off', recommended: 'fresh', options: [{ key: 'fresh' }, { key: 'go-on' }] });
  });

  it.each<[string, ContextLimitEnd, string | undefined]>([
    ['an unwritten hand-off', { kind: 'hand-off', name: 'S1', written: false, next: 'ask' }, 'hand-off missing: S1'],
    ['a written hand-off', { kind: 'hand-off', name: 'S1', written: true, next: 'fresh' }, undefined],
    ['no limit', { kind: 'none' }, undefined],
    ['a restart', { kind: 'restart' }, CRITIC_RESTARTED],
  ])('the context limit line of %s', (_case, end, line) => {
    const logged = contextLimitLine(end);

    expect(logged).toBe(line);
  });
});
