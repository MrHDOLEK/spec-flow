import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ModelWindows } from '../../core/process-engine/io/index.ts';
import { ContextMeter, HAND_OFF_MESSAGE, HandOffGuard, type HandOffSettings, type MeterSettings } from '../../core/process-engine/operators/index.ts';
import { type TurnRole, type MeterEvent, WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import { contextWindowsPath, FileModelWindows } from '../context-windows-file/index.ts';
import type { StreamEvent } from './index.ts';
import { meterEvent } from './launch-context-limit.ts';
import { meterStream } from './stream-meter.ts';

const AT = new Date('2026-12-06T10:00:00Z');

function noRecord(): ModelWindows {
  const windows = new Map<string, number>();
  return { window: (model) => windows.get(model), record: (model, tokens) => void windows.set(model, tokens) };
}

type MeteredStep = { owner: string; noteActor: string; role: TurnRole };

const ANALYST: MeteredStep = { owner: 'analyst', noteActor: 'analyst', role: 'actor' };

function meter(settings: Partial<MeterSettings> = {}, step: MeteredStep = ANALYST): { meter: ContextMeter; events: MeterEvent[] } {
  const events: MeterEvent[] = [];
  const made = new ContextMeter({
    limitTokens: 500_000,
    windowTokens: 200_000,
    windows: noRecord(),
    sink: (reading) => events.push(meterEvent(step, reading)),
    now: () => AT,
    ...settings,
  });
  return { meter: made, events };
}

function assistant(id: string, input: number, cacheRead: number, cacheCreation: number, parent: string | null = null): StreamEvent {
  return {
    type: 'assistant',
    parent_tool_use_id: parent,
    message: {
      id,
      model: 'claude-opus-4-5',
      content: [{ type: 'text', text: 'working' }],
      usage: { input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheCreation, output_tokens: 40 },
    },
  };
}

function result(windows: Record<string, number>): StreamEvent {
  return {
    type: 'result',
    subtype: 'success',
    modelUsage: Object.fromEntries(Object.entries(windows).map(([model, contextWindow]) => [model, { contextWindow, inputTokens: 10 }])),
  };
}

describe('meter', () => {
  it('meter: the context in use from final usage, the effective limit and the meter event', () => {
    const { meter: claude, events } = meter({}, { owner: 'S1', noteActor: 'developer', role: 'slice' });
    meterStream(claude, { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 999_999 } } } });
    meterStream(claude, assistant('msg_1', 10, 100_000, 5_000));
    meterStream(claude, assistant('msg_1', 10, 100_000, 5_000));
    meterStream(claude, assistant('msg_2', 10, 150_000, 9_990));
    expect(events).toEqual([
      { at: AT, agentKey: 'S1', stage: 'developer', lane: 'S1', usedTokens: 105_010, limitTokens: 160_000, windowTokens: 200_000, atLimit: false },
      { at: AT, agentKey: 'S1', stage: 'developer', lane: 'S1', usedTokens: 160_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true },
    ]);
    meterStream(claude, { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 160_000 } });
    expect(claude.usedTokens).toBe(0);
    claude.raise();
    expect(claude.limitTokens).toBe(190_000);

    const { meter: mastra, events: mastraEvents } = meter({ limitTokens: 100_000 });
    mastra.runner({ kind: 'usage', usage: { uncachedInputTokens: 90_000, outputTokens: 500, cacheReadTokens: 9_000, cacheCreationTokens: 1_000 } });
    expect(mastraEvents.at(-1)).toMatchObject({ usedTokens: 100_000, limitTokens: 100_000, atLimit: true });
  });

  it('meter: a sub-agent turn is skipped', () => {
    const { meter: claude, events } = meter();
    meterStream(claude, assistant('msg_1', 10, 20_000, 0));
    meterStream(claude, assistant('msg_sub', 10, 190_000, 0, 'toolu_task'));
    expect(claude.usedTokens).toBe(20_010);
    expect(events).toHaveLength(1);

    const { meter: mastra, events: mastraEvents } = meter();
    mastra.runner({ kind: 'usage', parentToolUseId: 'call_1', usage: { uncachedInputTokens: 190_000, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 } });
    expect(mastra.usedTokens).toBe(0);
    expect(mastraEvents).toEqual([]);
  });

  it('meter: the window is known before the first result', () => {
    const windows = new FileModelWindows(contextWindowsPath(mkdtempSync(join(tmpdir(), 'meter-'))));
    const first = meter({ model: 'opus', windows }).meter;
    expect(first.windowTokens).toBe(200_000);
    expect(first.limitTokens).toBe(160_000);
    meterStream(first, assistant('msg_1', 10, 1_000, 0));
    meterStream(first, result({ 'claude-opus-4-5': 1_000_000, 'claude-haiku-4-5': 200_000 }));
    expect(first.limitTokens).toBe(500_000);

    const next = meter({ model: 'opus', windows }).meter;
    expect(next.windowTokens).toBe(1_000_000);
    expect(next.limitTokens).toBe(500_000);
    expect(meter({ model: 'sonnet', windows }).meter.windowTokens).toBe(200_000);
    expect(windows.window('claude-haiku-4-5')).toBe(200_000);

    const mastra = meter({ model: 'openai/gpt-5', windows }).meter;
    mastra.runner({ kind: 'usage', model: 'openai/gpt-5', usage: { uncachedInputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 } });
    mastra.runner({ kind: 'result', sessionId: 's', isError: false, windows: { 'openai/gpt-5': 400_000 } });
    expect(meter({ model: 'openai/gpt-5', windows }).meter.limitTokens).toBe(320_000);
  });
});

function handOffGuard(settings: Partial<HandOffSettings> = {}): HandOffGuard {
  return new HandOffGuard({ name: 'writer', tools: new Set([WRITE_HAND_OFF]), graceCalls: 3, start: 'first', raiser: { raise: () => undefined }, ...settings });
}

function metered(start: HandOffSettings['start']): { meter: ContextMeter; guard: HandOffGuard } {
  const made: { guard?: HandOffGuard } = {};
  const meter = new ContextMeter({
    limitTokens: 500_000,
    windowTokens: 200_000,
    windows: { window: () => undefined, record: () => undefined },
    raised: start === 'go-on',
    sink: (reading) => made.guard?.metered(meterEvent({ owner: 'writer', noteActor: 'writer', role: 'actor' }, reading)),
    now: () => AT,
  });
  made.guard = handOffGuard({ start, raiser: meter });
  return { meter, guard: made.guard };
}

function used(tokens: number) {
  return { type: 'assistant', message: { id: `msg_${tokens}`, model: 'claude-opus-4-5', usage: { input_tokens: tokens } } };
}

describe('hand-off', () => {
  it('hand-off: go on does not re-fire', () => {
    const wentOn = metered('go-on');
    meterStream(wentOn.meter, used(170_000));
    expect(wentOn.guard.message()).toBeUndefined();
    meterStream(wentOn.meter, used(185_000));
    expect(wentOn.guard.message()).toBeUndefined();
    meterStream(wentOn.meter, used(190_000));
    expect(wentOn.guard.message()).toBe(HAND_OFF_MESSAGE);
    wentOn.guard.wrote();
    expect(wentOn.guard.ending()).toEqual({ kind: 'hand-off', name: 'writer', written: true, next: 'fresh' });

    const fresh = metered('fresh');
    meterStream(fresh.meter, used(165_000));
    expect(fresh.meter.limitTokens).toBe(190_000);
    expect(fresh.guard.message()).toBeUndefined();
    meterStream(fresh.meter, used(191_000));
    expect(fresh.guard.message()).toBe(HAND_OFF_MESSAGE);
  });
});
