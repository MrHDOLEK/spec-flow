import { describe, expect, it } from 'vitest';
import { type MeterEvent, WRITE_HAND_OFF } from '../values/index.ts';
import { HAND_OFF_MESSAGE, HandOffGuard, type HandOffSettings } from './index.ts';

const SERVED_WRITE_HAND_OFF = `mcp__tools__${WRITE_HAND_OFF}`;
const SERVED_OTHER_TOOL = 'mcp__tools__read_page';

function reading(usedTokens: number, limitTokens = 160_000): MeterEvent {
  return { at: new Date(0), agentKey: 'writer', stage: 'writer', usedTokens, limitTokens, windowTokens: 200_000, atLimit: usedTokens >= limitTokens };
}

function guard(settings: Partial<HandOffSettings> = {}): HandOffGuard {
  return new HandOffGuard({ name: 'writer', tools: new Set([WRITE_HAND_OFF, SERVED_WRITE_HAND_OFF]), graceCalls: 3, start: 'first', raiser: { raise: () => undefined }, ...settings });
}

describe('hand-off', () => {
  it('hand-off: tool calls after the grace are denied', () => {
    const writer = guard();
    expect(writer.metered(reading(150_000))).toBeUndefined();
    expect(writer.message()).toBeUndefined();
    writer.metered(reading(161_000));
    expect(writer.decide('Bash')).toEqual({ kind: 'pass' });
    expect(writer.message()).toBe(HAND_OFF_MESSAGE);
    expect(writer.message()).toBeUndefined();
    expect(writer.messageSent).toBe(true);
    expect(['Bash', 'Read', 'Bash'].map((tool) => writer.decide(tool).kind)).toEqual(['pass', 'pass', 'pass']);
    expect(writer.decide('Bash')).toEqual({ kind: 'deny', reason: HAND_OFF_MESSAGE });
    expect(writer.decide(SERVED_OTHER_TOOL)).toEqual({ kind: 'deny', reason: HAND_OFF_MESSAGE });
    expect(writer.decide(SERVED_WRITE_HAND_OFF)).toEqual({ kind: 'pass' });
    expect(writer.ending()).toEqual({ kind: 'hand-off', name: 'writer', written: false, next: 'ask' });
    writer.wrote();
    expect(writer.ending()).toEqual({ kind: 'hand-off', name: 'writer', written: true, next: 'ask' });
  });

  it('hand-off: parallel calls count one by one', async () => {
    const writer = guard();
    writer.metered(reading(170_000));
    writer.message();
    const preToolUse = async (tool: string) => {
      const verdict = writer.decide(tool);
      await Promise.resolve();
      return verdict.kind;
    };
    expect(await Promise.all(['Bash', 'Bash', 'Grep', 'Bash'].map(preToolUse))).toEqual(['pass', 'pass', 'pass', 'deny']);
  });

  it('hand-off: a step with no hand-off name ends at the limit and restarts', () => {
    const unnamed = guard({ name: undefined });
    expect(unnamed.metered(reading(150_000))).toBeUndefined();
    expect(unnamed.metered(reading(160_000))).toBe('end-step');
    expect(unnamed.message()).toBeUndefined();
    expect(unnamed.decide('Read')).toEqual({ kind: 'pass' });
    const end = unnamed.ending();
    expect(end).toEqual({ kind: 'restart' });
  });
});
