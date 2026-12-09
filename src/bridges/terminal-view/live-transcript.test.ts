import { describe, expect, it } from 'vitest';
import type { TranscriptEvent } from '../../core/process-engine/values/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { LiveTranscript, STREAM_LINES } from './live-transcript.ts';
import { trimmed } from './rendered-lines.fixture.ts';

const SHOWN_PREFIX = 5;

function shownPrefix(text: string, secret: string): string | undefined {
  for (let size = secret.length; size >= SHOWN_PREFIX; size -= 1) if (text.includes(secret.slice(0, size))) return secret.slice(0, size);
  return undefined;
}

describe('live transcript', () => {
  it('view: two owners stream at once, each in its own block of the last lines', () => {
    const committed: string[] = [];
    const transcript = new LiveTranscript({
      redactor: new SecretRedactor(),
      commit: (owner, entries) => committed.push(`${owner}: ${entries.flatMap((entry) => trimmed(entry.render(80))).filter((line) => line !== '').join(' | ')}`),
      label: (owner) => (owner === 'S1' ? 'developer/S1 slice' : `${owner} work`),
    });
    const take = (event: TranscriptEvent) => transcript.take(event);
    take({ kind: 'text-delta', agentKey: 'analyst', delta: 'alpha one ' });
    take({ kind: 'text-delta', agentKey: 'S1', delta: 'beta one ' });
    take({ kind: 'text-delta', agentKey: 'analyst', delta: 'alpha two' });
    take({ kind: 'text-delta', agentKey: 'S1', delta: 'beta two' });
    take({ kind: 'tool-call', agentKey: 'S1', id: 't1', name: 'Read', shortForm: 'a.ts' });
    expect(trimmed(transcript.render(80))).toEqual(['analyst work', 'alpha one alpha', 'developer/S1 slice', 'beta one beta', '● Read(a.ts)']);
    take({ kind: 'text', agentKey: 'analyst', text: 'alpha one alpha two' });
    take({ kind: 'tool-result', agentKey: 'S1', id: 't1', ok: true, shortForm: '' });
    expect(committed).toEqual(['analyst: alpha one alpha two', 'S1: ● Read(a.ts) |   ⎿ ok']);
    expect(trimmed(transcript.render(80))).toEqual(['developer/S1 slice', 'beta one beta']);
    take({ kind: 'text-delta', agentKey: 'S1', delta: `${Array.from({ length: 20 }, (_, index) => `\n\nline ${index}`).join('')}\n` });
    const block = trimmed(transcript.render(80));
    expect(block).toHaveLength(STREAM_LINES + 1);
    expect(block.at(-1)).toBe('line 19');
    transcript.endAll();
    expect(committed.at(-1)).toContain('line 19');
    expect(transcript.render(80)).toEqual([]);
  });

  it('transcript: the tool calls of a sub-agent show under the call that started it', () => {
    const committed: string[] = [];
    const transcript = new LiveTranscript({
      redactor: new SecretRedactor(),
      commit: (owner, entries) => committed.push(`${owner}: ${entries.flatMap((entry) => trimmed(entry.render(80))).join(' | ')}`),
      label: (owner) => `${owner} work`,
    });
    transcript.take({ kind: 'tool-call', agentKey: 'analyst', id: 'task-1', name: 'Task', shortForm: 'find the callers' });
    for (const [id, summary] of [['s1', 'TODO'], ['s2', 'src'], ['s3', 'a.ts'], ['s4', 'b.ts']]) {
      transcript.take({ kind: 'tool-call', agentKey: 'analyst', id: id ?? '', name: 'Grep', shortForm: summary ?? '', parent: 'task-1' });
    }
    expect(trimmed(transcript.render(80))).toEqual(['analyst work', '● Task(find the callers)', '  ↳ Grep(src)', '  ↳ Grep(a.ts)', '  ↳ Grep(b.ts)']);
    transcript.take({ kind: 'tool-result', agentKey: 'analyst', id: 'task-1', ok: true, shortForm: 'found' });
    transcript.take({ kind: 'tool-call', agentKey: 'analyst', id: 's5', name: 'Read', shortForm: 'late.ts', parent: 'task-1' });
    expect(committed).toEqual(['analyst: ● Task(find the callers) |   ⎿ ok', 'analyst:   ↳ Read(late.ts)']);
    expect(transcript.render(80)).toEqual([]);
  });

  it('redaction: a streamed secret shows no prefix in any frame, and Markdown never spells a secret', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const token = `ghp_${'a1'.repeat(18)}`;
    const bearer = 'Bearer abcdefghijklmnopqrstuvwx';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    redactor.remember('PASS', 'hunter_two_42x');
    const committed: string[] = [];
    const transcript = new LiveTranscript({ redactor, commit: (_owner, entries) => committed.push(...entries.flatMap((entry) => trimmed(entry.render(80)))), label: (owner) => owner });
    const text = `The key is ${secret}, the token ${token} and ${bearer}. Done\n`;
    for (const character of text) {
      transcript.take({ kind: 'text-delta', agentKey: 'analyst', delta: character });
      const frame = trimmed(transcript.render(80)).join('\n');
      for (const value of [secret, token, bearer]) expect(shownPrefix(frame, value)).toBeUndefined();
    }
    expect(trimmed(transcript.render(80)).join(' ')).toContain('The key is [secret: DUMMY], the token [secret: ghp_] and [secret: bearer] Done');

    transcript.take({ kind: 'text-delta', agentKey: 'S1', delta: 'pass is hunter\\_two\\_42x ok\n' });
    const live = trimmed(transcript.render(80)).join('\n');
    expect(live).not.toContain('hunter_two_42x');
    expect(live).toContain('pass is hunter\\_two\\_42x ok');
    transcript.take({ kind: 'text', agentKey: 'S1', text: '**pass** is hunter\\_two\\_42x' });
    transcript.endAll();
    expect(committed.join('\n')).not.toContain('hunter_two_42x');
    expect(committed).toContain('**pass** is hunter\\_two\\_42x');
  });
});
