import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StreamEvent } from '../adapters/coding-agent/index.ts';
import type { MeterEvent } from '../core/process-engine/values/index.ts';
import { HAND_OFF_MESSAGE, HandOffGuard, type HandOffSettings } from '../core/process-engine/operators/index.ts';
import { WRITE_HAND_OFF } from '../core/process-engine/values/index.ts';
import { ContextMeter, type MeterSettings } from './context-meter.ts';
import { contextWindowsPath, FileModelWindows, type ModelWindows } from './model-windows.ts';

const AT = new Date('2026-12-06T10:00:00Z');

function noRecord(): ModelWindows {
  const windows = new Map<string, number>();
  return { window: (model) => windows.get(model), record: (model, tokens) => void windows.set(model, tokens) };
}

function meter(settings: Partial<MeterSettings> = {}): { meter: ContextMeter; events: MeterEvent[] } {
  const events: MeterEvent[] = [];
  const made = new ContextMeter({
    owner: 'analyst',
    actor: 'analyst',
    limitTokens: 500_000,
    windowTokens: 200_000,
    windows: noRecord(),
    sink: (event) => events.push(event),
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
    const { meter: claude, events } = meter({ slice: 'S1', owner: 'S1', actor: 'developer' });
    claude.stream({ type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 999_999 } } } });
    claude.stream(assistant('msg_1', 10, 100_000, 5_000));
    claude.stream(assistant('msg_1', 10, 100_000, 5_000));
    claude.stream(assistant('msg_2', 10, 150_000, 9_990));
    expect(events).toEqual([
      { at: AT, owner: 'S1', actor: 'developer', slice: 'S1', usedTokens: 105_010, limitTokens: 160_000, windowTokens: 200_000, atLimit: false },
      { at: AT, owner: 'S1', actor: 'developer', slice: 'S1', usedTokens: 160_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true },
    ]);
    claude.stream({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 160_000 } });
    expect(claude.usedTokens).toBe(0);
    claude.raise();
    expect(claude.limitTokens).toBe(190_000);

    const { meter: mastra, events: mastraEvents } = meter({ limitTokens: 100_000 });
    mastra.runner({ kind: 'usage', usage: { uncachedInputTokens: 90_000, outputTokens: 500, cacheReadTokens: 9_000, cacheCreationTokens: 1_000 } });
    expect(mastraEvents.at(-1)).toMatchObject({ usedTokens: 100_000, limitTokens: 100_000, atLimit: true });
  });

  it('meter: a sub-agent turn is skipped', () => {
    const { meter: claude, events } = meter();
    claude.stream(assistant('msg_1', 10, 20_000, 0));
    claude.stream(assistant('msg_sub', 10, 190_000, 0, 'toolu_task'));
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
    first.stream(assistant('msg_1', 10, 1_000, 0));
    first.stream(result({ 'claude-opus-4-5': 1_000_000, 'claude-haiku-4-5': 200_000 }));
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
    owner: 'writer',
    actor: 'writer',
    limitTokens: 500_000,
    windowTokens: 200_000,
    windows: { window: () => undefined, record: () => undefined },
    raised: start === 'go-on',
    sink: (event) => made.guard?.metered(event),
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
    wentOn.meter.stream(used(170_000));
    expect(wentOn.guard.message()).toBeUndefined();
    wentOn.meter.stream(used(185_000));
    expect(wentOn.guard.message()).toBeUndefined();
    wentOn.meter.stream(used(190_000));
    expect(wentOn.guard.message()).toBe(HAND_OFF_MESSAGE);
    wentOn.guard.wrote();
    expect(wentOn.guard.ending()).toEqual({ kind: 'hand-off', name: 'writer', written: true, next: 'fresh' });

    const fresh = metered('fresh');
    fresh.meter.stream(used(165_000));
    expect(fresh.meter.limitTokens).toBe(190_000);
    expect(fresh.guard.message()).toBeUndefined();
    fresh.meter.stream(used(191_000));
    expect(fresh.guard.message()).toBe(HAND_OFF_MESSAGE);
  });
});
