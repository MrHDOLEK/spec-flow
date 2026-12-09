import { afterAll, describe, expect, it } from 'vitest';
import { RecordingTurnHost } from '../../core/process-engine/io/agent-runner.fixture.ts';
import { installPath } from '../../lib/install-root/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { stubbedRunner, workFolder } from './coding-agent-runner.fixture.ts';

const RAW_STREAM = installPath('src', 'run-continuity', 'corpora', 'raw-stream.jsonl');

describe('raw stream', { timeout: PROCESS_TEST_MS }, () => {
  const { runner, run, request } = stubbedRunner({ STUB_MODE: 'replay', STUB_REPLAY: RAW_STREAM });

  afterAll(async () => {
    await run.processes.endAll(0);
  });

  it('the recorded raw stream reaches the host as its tool calls by kind, and the turn ends with its text in its session', async () => {
    const host = new RecordingTurnHost();

    const end = await host.recordEnd(runner.start(request(workFolder()), host, new AbortController().signal));

    expect({ end, events: host.events, sessions: host.sessions }).toEqual({
      end: { kind: 'ended', session: 'stub-session-1', text: 'done' },
      events: ['call: agent-tool', 'call: other', 'call: shell', 'call: agent-tool', 'end: ended'],
      sessions: ['stub-session-1'],
    });
  });
});
