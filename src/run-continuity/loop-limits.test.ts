import { describe, expect, it } from 'vitest';
import { CRITIC_RESTARTED } from '../processes/spec-flow/values/index.ts';
import { extensionLine, LOOP_LIMITS } from '../processes/spec-flow/values/index.ts';
import { limitVerdict } from '../processes/spec-flow/rules/index.ts';

function log(...lines: string[]): string {
  return ['## Log', ...lines.map((line, index) => `- 2026-12-03 10:${String(index).padStart(2, '0')} — ${line}`)].join(
    '\n',
  );
}

describe('limit', () => {
  it('limit: three returns to one actor, counted by work started, extended by the owner', () => {
    const three = log('work started: a', 'work started: b', 'work started: c');
    expect(LOOP_LIMITS.reentries).toBe(3);
    expect(limitVerdict(log('work started: a', 'work started: b'), 'reentries').kind).toBe('within');
    expect(limitVerdict(three, 'reentries')).toEqual({ kind: 'reached', count: 3, allowed: 3 });
    expect(limitVerdict(`${three}\n- 2026-12-03 11:00 — limit extended: reentries 2`, 'reentries')).toEqual({
      kind: 'within',
      count: 3,
      allowed: 5,
    });
  });

  it('limit: five build rounds, counted by round lines with a number and a colon', () => {
    const rounds = log('round 1: red', 'round 2: red', 'round 3: red', 'round 4: red', 'round 5 fixes', 'round x: no');
    expect(LOOP_LIMITS.rounds).toBe(5);
    expect(limitVerdict(rounds, 'rounds')).toEqual({ kind: 'within', count: 4, allowed: 5 });
    expect(limitVerdict(`${rounds}\n- 2026-12-03 11:00 — round 5: red`, 'rounds').kind).toBe('reached');
  });

  it('limit: two critics in one entry, counted since the last work started', () => {
    const entry = log('critic started', 'critic started', 'limit extended: critics 4', 'work started: again', 'critic started');
    expect(LOOP_LIMITS.critics).toBe(2);
    expect(limitVerdict(entry, 'critics')).toEqual({ kind: 'within', count: 1, allowed: 2 });
    expect(limitVerdict(`${entry}\n- 2026-12-03 11:00 — critic started`, 'critics').kind).toBe('reached');
    expect(extensionLine('critics', '2')).toEqual({ kind: 'extension', line: 'limit extended: critics 2' });
    expect(extensionLine('critics', '-1').kind).toBe('refused');
  });

  it('limit: the boundary critics stay outside the critics limit', () => {
    const entry = log('work started', 'critic started', 'boundary critic started: scale', 'boundary critic started: losing-option');
    expect(limitVerdict(entry, 'critics')).toEqual({ kind: 'within', count: 1, allowed: 2 });
  });
});

describe('hand-off', () => {
  it('hand-off: a third ends the step', () => {
    const two = log('work started', 'hand-off written: analyst', 'hand-off missing: analyst', 'hand-off written: S1');
    expect(limitVerdict(two, 'handOffs', 'analyst')).toEqual({ kind: 'within', count: 2, allowed: 2 });
    expect(limitVerdict(two, 'handOffs', 'S1')).toEqual({ kind: 'within', count: 1, allowed: 2 });
    const third = `${two}\n- 2026-12-06 11:00 — hand-off written: analyst`;
    expect(limitVerdict(third, 'handOffs', 'analyst')).toEqual({ kind: 'reached', count: 3, allowed: 2 });
    expect(limitVerdict(`${third}\n- 2026-12-06 11:01 — work started: again`, 'handOffs', 'analyst').kind).toBe('within');
  });

  it('hand-off: a critic restart counts in its own limit', () => {
    const restarts = log('work started', 'critic started', `${CRITIC_RESTARTED}`, `${CRITIC_RESTARTED}`);
    expect(limitVerdict(restarts, 'criticRestarts')).toEqual({ kind: 'within', count: 2, allowed: 2 });
    expect(limitVerdict(`${restarts}\n- 2026-12-06 11:00 — ${CRITIC_RESTARTED}`, 'criticRestarts').kind).toBe('reached');
    expect(limitVerdict(`${restarts}\n- 2026-12-06 11:00 — critic started`, 'criticRestarts').count).toBe(0);
    expect(limitVerdict(restarts, 'critics')).toEqual({ kind: 'within', count: 1, allowed: 2 });

    const reviewer = log('work started', CRITIC_RESTARTED, CRITIC_RESTARTED, 'round 1: 2 findings fixed', CRITIC_RESTARTED);
    expect(limitVerdict(reviewer, 'criticRestarts')).toEqual({ kind: 'within', count: 1, allowed: 2 });
    const boundary = log('critic started', CRITIC_RESTARTED, CRITIC_RESTARTED, 'boundary critic started: S1', CRITIC_RESTARTED);
    expect(limitVerdict(boundary, 'criticRestarts').count).toBe(1);
  });
});
