import { describe, expect, it } from 'vitest';
import { CallbackWatch } from './callback-watch.ts';
import { compactedLine, StallTimer, toolCallOf, usageLimitSuspension } from './step-watch.ts';
import type { StreamEvent } from './actor-stream.ts';
import { ContextMeter } from '../../core/process-engine/operators/index.ts';
import { meterStream } from './stream-meter.ts';
import type { MeterReading } from '../../core/process-engine/values/index.ts';
import { streamProgress } from './stream-progress.ts';
import { RunActivity } from './run-activity.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { inputSummary, transcriptEvents } from './actor-transcript.ts';

function streamed(event: Record<string, unknown>, parent: string | null = null): StreamEvent {
  return { type: 'stream_event', event, parent_tool_use_id: parent, session_id: 's-1', uuid: 'u-1' };
}

function textDelta(text: string, parent: string | null = null): StreamEvent {
  return streamed({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, parent);
}

const MESSAGE_START = streamed({ type: 'message_start', message: { id: 'msg_1', usage: { input_tokens: 999_999, cache_read_input_tokens: 5 } } });
const BLOCK_START = streamed({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'Bash', input: {} } });
const INPUT_DELTA = streamed({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"npm' } });
const THINKING_DELTA = streamed({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } });
const STALL_MINUTES = 0.001;
const PLAIN = new SecretRedactor();
const SECRET = 'dummyvalue0123456789abcdef';
const STREAM_EVENTS = [MESSAGE_START, BLOCK_START, INPUT_DELTA, THINKING_DELTA, textDelta('Hel'), textDelta('lo')];

describe('transcript', () => {
  it('transcript: text deltas, a finished text, a tool call and its result', () => {
    expect([textDelta('Hel'), textDelta('lo')].flatMap((event) => transcriptEvents('analyst', event, PLAIN))).toEqual([
      { kind: 'text-delta', agentKey: 'analyst', delta: 'Hel' },
      { kind: 'text-delta', agentKey: 'analyst', delta: 'lo' },
    ]);
    const assistant: StreamEvent = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: {
        content: [
          { type: 'text', text: 'Hello, I read it.' },
          { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/x.ts', limit: 20 } },
          { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test\n  && npm run lint', description: 'run the checks' } },
        ],
      },
    };
    expect(transcriptEvents('analyst', assistant, PLAIN)).toEqual([
      { kind: 'text', agentKey: 'analyst', text: 'Hello, I read it.' },
      { kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Read', shortForm: 'src/x.ts' },
      { kind: 'tool-call', agentKey: 'analyst', id: 't2', name: 'Bash', shortForm: 'npm test && npm run lint' },
    ]);
    const results: StreamEvent = {
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '\n  line one\nline two' }] },
          { type: 'tool_result', tool_use_id: 't2', is_error: true, content: 'Exit code 1\nlint failed' },
        ],
      },
    };
    expect(transcriptEvents('S1', results, PLAIN)).toEqual([
      { kind: 'tool-result', agentKey: 'S1', id: 't1', ok: true, shortForm: 'line one' },
      { kind: 'tool-result', agentKey: 'S1', id: 't2', ok: false, shortForm: 'Exit code 1' },
    ]);
  });

  it('transcript: the redactor sees the whole input and result before the summary is cut', () => {
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', SECRET);
    const command = `${'y'.repeat(105)} -H 'Token: ${SECRET}'`;
    const content = `${'x'.repeat(103)} Bearer abcdefghijklmnopqrstuvwxyz0123456789`;
    const [call] = transcriptEvents('S1', { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command } }] } }, redactor);
    const [result] = transcriptEvents('S1', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content }] } }, redactor);
    for (const event of [call, result]) {
      const summary = event && 'shortForm' in event ? event.shortForm : '';
      expect(summary).toHaveLength(120);
      expect(summary).toMatch(/\[secret: |…$/);
      for (let size = 5; size <= SECRET.length; size += 1) expect(summary).not.toContain(SECRET.slice(0, size));
      expect(summary).not.toContain('Bearer abc');
    }
    expect(call).toMatchObject({ shortForm: `${'y'.repeat(105)} -H 'Token: [s…` });
    expect(result).toMatchObject({ shortForm: `${'x'.repeat(103)} [secret: bearer]` });
  });

  it('transcript: a sub-agent tool call is marked with the call that started the sub-agent', () => {
    const turn: StreamEvent = { type: 'assistant', parent_tool_use_id: 'task-1', message: { content: [{ type: 'text', text: 'looking' }, { type: 'tool_use', id: 's1', name: 'Grep', input: { pattern: 'TODO' } }] } };
    expect(transcriptEvents('analyst', turn, PLAIN)).toEqual([{ kind: 'tool-call', agentKey: 'analyst', id: 's1', name: 'Grep', shortForm: 'TODO', parent: 'task-1' }]);
  });

  it('transcript: unknown events, other stream events, empty text and sub-agent text give nothing', () => {
    const ignored: StreamEvent[] = [
      { type: 'system', subtype: 'init', session_id: 's-1' },
      { type: 'result', subtype: 'success', result: 'done', total_cost_usd: 0.1 },
      { type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
      { type: 'assistant', message: { content: [{ type: 'text', text: '   ' }, { type: 'thinking', thinking: 'hmm' }] } },
      { type: 'assistant', parent_tool_use_id: 'task-1', message: { content: [{ type: 'text', text: 'inside a sub-agent' }] } },
      { type: 'user', parent_tool_use_id: 'task-1', message: { content: [{ type: 'tool_result', tool_use_id: 's1', content: 'found' }] } },
      textDelta('inside a sub-agent', 'task-1'),
      { type: 'user', message: { content: 'a plain prompt' } },
      { type: 'mystery' },
      {},
      ...STREAM_EVENTS.slice(0, 4),
    ];
    expect(ignored.flatMap((event) => transcriptEvents('analyst', event, PLAIN))).toEqual([]);
  });

  it('transcript: a tool input becomes one short line', () => {
    expect(inputSummary({}, PLAIN)).toBe('');
    expect(inputSummary(undefined, PLAIN)).toBe('');
    expect(inputSummary('just words', PLAIN)).toBe('just words');
    expect(inputSummary({ pattern: 'TODO', path: 'src' }, PLAIN)).toBe('src');
    expect(inputSummary({ count: 3 }, PLAIN)).toBe('{"count":3}');
    expect(inputSummary({ command: 'x'.repeat(300) }, PLAIN)).toHaveLength(120);
  });

  it('stream: stream events leave the stall timer, the meter, the callback watch, the activity and the stop checks alone', async () => {
    const redactor = new SecretRedactor();
    let stalled = '';
    let now = 0;
    const stall = new StallTimer(STALL_MINUTES, (detail) => {
      stalled = detail;
    }, redactor);
    stall.start();
    stall.seen({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't0', name: 'Read', input: { file_path: 'a.md' } }] } });
    const meterEvents: MeterReading[] = [];
    const meter = new ContextMeter({
      limitTokens: 500_000,
      windowTokens: 200_000,
      windows: { window: () => undefined, record: () => {} },
      sink: (reading) => meterEvents.push(reading),
      now: () => new Date(now),
    });
    const watch = new CallbackWatch();
    const activity = new RunActivity(() => new Date(now), redactor);
    activity.started('analyst', []);
    for (const event of STREAM_EVENTS) {
      now += 1000;
      stall.seen(event);
      meterStream(meter, event);
      expect(watch.streamEvent(event)).toBeUndefined();
      expect(activity.streamed('analyst', event)).toEqual([]);
      expect(streamProgress(event)).toEqual([]);
      expect(toolCallOf(event, redactor)).toBeUndefined();
      expect(usageLimitSuspension(event)).toBeUndefined();
      expect(compactedLine(event)).toBeUndefined();
    }
    expect(meterEvents).toEqual([]);
    expect(meter.usedTokens).toBe(0);
    while (stalled === '') await new Promise((next) => setTimeout(next, 5));
    expect(stalled).toBe('Read: {"file_path":"a.md"}');
    const lines = activity.lines({ head: 'ZZ-1', sessions: [{ owner: 'analyst', role: 'actor', noteActor: 'analyst', sessionId: 's-1' }], stallLeft: new Map(), pids: [] });
    expect(lines).toContain('analyst (actor, note analyst): session s-1, up 6s, no tool call yet');
    expect(lines).toContain('API-price estimate so far: unknown');
  });
});
