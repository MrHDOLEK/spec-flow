import { describe, expect, it } from 'vitest';
import { ACTOR_CALLED_STOPS, type ActorCalledStop, NAMED_STOPS, stopOfSuspendLine, suspendLine } from '../processes/spec-flow/values/index.ts';
import { decideStop } from '../processes/spec-flow/rules/index.ts';

const EXTRA_FILE_LIST =
  'clarify, reopened, blocks, gate-step, loop-limit, red-rounds, agents-over-5, public-push, postmortem-actions, permission-prompt, stalled, final-review, close-stopped, usage-limit, foreign-line, context-limit, owner-words';

function provesActorStop(name: ActorCalledStop, line: string) {
  const decision = decideStop(name, line, { kind: 'human' });
  expect(decision.kind).toBe('suspend');
  if (decision.kind !== 'suspend') return;
  expect(decision.suspension).toEqual({ stop: name, detail: line });
  const written = suspendLine(decision.suspension);
  expect(written).toBe(`run suspended: ${name}: ${line}`);
  expect(stopOfSuspendLine(written)).toBe(name);
}

describe('named stops', () => {
  it('named stops: the seventeen names of the extra file, in its order', () => {
    expect(NAMED_STOPS.join(', ')).toBe(EXTRA_FILE_LIST);
  });

  it('named stops: an unknown name or a stop the run owns is refused', () => {
    expect(decideStop('nap', 'tired', { kind: 'human' })).toMatchObject({ kind: 'refused' });
    expect(decideStop('stalled', 'tired', { kind: 'human' })).toEqual({
      kind: 'refused',
      reply: "refused: the run itself stops with 'stalled', an actor does not",
    });
    expect(decideStop('blocks', '', { kind: 'human' })).toMatchObject({ kind: 'refused' });
    expect(decideStop('blocks', 'one\ntwo', { kind: 'human' })).toMatchObject({ kind: 'refused' });
  });

  it('stop: reopened', () => provesActorStop('reopened', 'Q2 changes the owner answer to A1'));
  it('stop: blocks', () => provesActorStop('blocks', 'the store refuses two writers'));
  it('stop: gate-step', () => provesActorStop('gate-step', 'G3 waiting on the owner: npm run gate'));
  it('stop: red-rounds', () => provesActorStop('red-rounds', 'three red rounds on the lock test'));
  it('stop: agents-over-5', () => provesActorStop('agents-over-5', '6 slices, the owner named none'));
  it('stop: postmortem-actions', () => provesActorStop('postmortem-actions', '2 actions proposed: Tickets/ZZ-1/postmortem.md'));
  it('stop: final-review', () => provesActorStop('final-review', 'final review written'));
  it('stop: close-stopped', () => provesActorStop('close-stopped', 'G4 is neither green nor skipped'));

  it('stop: public-push', () => {
    provesActorStop('public-push', 'git push origin zz');
    expect(decideStop('public-push', 'git push origin zz', { kind: 'agent-lists' })).toEqual({
      kind: 'listed',
      logLine: "not pushed, on the final review's list: git push origin zz",
      reply: "not stopped: with auto the push goes on the final review's list. Do not push, and go on.",
    });
  });

  it('named stops: every stop an actor calls has its own test above', () => {
    expect([...ACTOR_CALLED_STOPS].sort()).toEqual(
      [
        'agents-over-5',
        'blocks',
        'close-stopped',
        'final-review',
        'gate-step',
        'postmortem-actions',
        'public-push',
        'red-rounds',
        'reopened',
      ].sort(),
    );
  });

  it('named stops: the usage limit line reads back as usage-limit', () => {
    const line = suspendLine({ stop: 'usage-limit', detail: '2026-12-03 18:00' });
    expect(line).toBe('run suspended: usage limit, resets 2026-12-03 18:00');
    expect(stopOfSuspendLine(line)).toBe('usage-limit');
  });
});
