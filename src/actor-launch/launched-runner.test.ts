import { describe, expect, it } from 'vitest';
import { codingTurn } from '../adapters/coding-agent/coding-agent-runner.fixture.ts';
import { RecordingTurnHost } from '../core/process-engine/io/agent-runner.fixture.ts';
import type { ActorOutcome, ActorStep, LaunchRun } from './actor-launch.ts';
import { answering, fakeRun, step } from './launch-run.fixture.ts';
import { LaunchedRunner } from './launched-runner.ts';

const SESSION = 'session-7';
const QUESTION = { id: 'A1', options: [{ key: 'keep', label: 'keep the store' }], recommended: 'keep' };

async function routedCalls(run: LaunchRun, launched: ActorStep): Promise<ActorOutcome> {
  run.sessionStarted(launched.owner, SESSION);
  await run.askOwner({ owner: launched.owner, sessionId: SESSION }, launched.noteActor, [QUESTION]);
  await run.stopRequested(launched.noteActor, 'stalled', 'no output for 30 minutes', 'the slice waits');
  return { kind: 'ended', sessionId: SESSION, text: '' };
}

describe('launched runner', () => {
  it('launched runner: the session start, the question and the stop request of a launch reach the turn host', async () => {
    const run = fakeRun('', answering('allow'));
    const host = new RecordingTurnHost();
    const runner = new LaunchedRunner(routedCalls, run, step('/tmp'));

    await runner.start(codingTurn('/tmp'), host);

    expect({ sessions: host.sessions, asked: host.asked, stops: host.stops, runSessions: run.sessions }).toEqual({
      sessions: [SESSION],
      asked: [[QUESTION]],
      stops: ['stalled: no output for 30 minutes\nthe slice waits'],
      runSessions: [],
    });
  });
});
