import { describe, expect, it } from 'vitest';
import type { ViewEvent } from '../../core/process-engine/api/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { markdownHoldsSecret } from '../../bridges/terminal-view/index.ts';
import { followerEvent } from './follower-events.ts';

describe('follower events', () => {
  it('redaction: a follower gets the transcript of a run, never a text delta, each finished block redacted whole, and plain text where Markdown spells a secret', () => {
    const secret = 'dummyvalue0123456789abcdef';
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY', secret);
    redactor.remember('PASS', 'hunter_two_42x');
    const transcript: ViewEvent[] = [
      { kind: 'text-delta', agentKey: 'analyst', delta: `key ${secret.slice(0, 13)}` },
      { kind: 'text-delta', agentKey: 'analyst', delta: secret.slice(13) },
      { kind: 'text', agentKey: 'analyst', text: `key ${secret}` },
      { kind: 'text', agentKey: 'analyst', text: 'pass is hunter\\_two\\_42x' },
      { kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Bash', shortForm: `echo ${secret}` },
      { kind: 'tool-result', agentKey: 'analyst', id: 't1', ok: false, shortForm: secret },
    ];

    const sent = transcript.flatMap((event) => followerEvent(event, redactor, markdownHoldsSecret) ?? []);

    expect(sent).toEqual([
      { kind: 'text', agentKey: 'analyst', text: 'key [secret: DUMMY]' },
      { kind: 'text', agentKey: 'analyst', text: 'pass is hunter\\_two\\_42x', plain: true },
      { kind: 'tool-call', agentKey: 'analyst', id: 't1', name: 'Bash', shortForm: 'echo [secret: DUMMY]' },
      { kind: 'tool-result', agentKey: 'analyst', id: 't1', ok: false, shortForm: '[secret: DUMMY]' },
    ]);
  });
});
