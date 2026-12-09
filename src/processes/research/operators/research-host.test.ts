import { describe, expect, it } from 'vitest';
import type { HumanChannel } from '#engine/api';
import type { ToolCallKind } from '#engine/values';
import { researchAskMode, researchCalls } from '../rules/index.ts';
import { newResearch, RESEARCHER_STEP } from '../values/index.ts';
import { researchHost } from './research-host.ts';

const ABSENT_HUMAN: HumanChannel = {
  present: false,
  choose: () => Promise.reject(new Error('no human here')),
  allowOrDeny: () => Promise.reject(new Error('no human here')),
  close: () => undefined,
};

const KINDS: readonly ToolCallKind[] = ['read', 'write', 'shell', 'fetch', 'agent-tool', 'other'];

function hostOverPlace() {
  const record = { state: newResearch('id', 'key', 'topic', 1), apply: () => undefined, save: async () => undefined };
  return researchHost({ record, rules: [researchCalls], mode: researchAskMode, cwd: '/research-place', human: ABSENT_HUMAN, signal: new AbortController().signal }, RESEARCHER_STEP);
}

describe('research host', () => {
  it('leaves a read to the launch, refuses a write and a shell call, passes an agent tool and asks for the rest', async () => {
    const host = hostOverPlace();

    const verdicts = await Promise.all(KINDS.map(async (kind) => [kind, await host.decideCall({ kind, name: kind, moment: 'before-call', input: { file_path: '/etc/hosts' } })]));

    expect(Object.fromEntries(verdicts)).toEqual({
      read: { kind: 'defer' },
      write: { kind: 'refuse', reason: 'research refuses a write call' },
      shell: { kind: 'refuse', reason: 'research refuses a shell call' },
      fetch: { kind: 'ask', source: 'unlisted' },
      'agent-tool': { kind: 'pass' },
      other: { kind: 'ask', source: 'unlisted' },
    });
  });
});
