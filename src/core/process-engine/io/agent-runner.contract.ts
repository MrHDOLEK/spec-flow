import { describe, expect, it } from 'vitest';
import type { AgentProfile, CallVerdict, TurnStop } from '../values/index.ts';
import type { RunnerParts, RunnerVerdict, TurnRequest } from './index.ts';
import { RecordingTurnHost, type TurnScript } from './agent-runner.fixture.ts';

const INTERRUPT: TurnStop = { kind: 'interrupt' };
const HANG_UP: TurnStop = { kind: 'abort', by: 'hang-up' };
const ASK: CallVerdict = { kind: 'ask', source: 'rule' };
const DEFER: CallVerdict = { kind: 'defer' };
const SITUATIONS = ['ready', 'outdated', 'missing'] as const;
const NON_EMPTY = /\S/;
const EARLIER_SESSION = 'earlier-session';

export function turnRequest(cwd: string, profile: AgentProfile): TurnRequest {
  return { step: 'answer', cwd, prompt: 'Say done.', profile, launch: 'judged', skills: [], start: 'first' };
}

export type CheckSituation = (typeof SITUATIONS)[number];

export type CheckVerdictKinds = Readonly<Record<CheckSituation, RunnerVerdict['kind']>>;

export type RunnerSetUp = {
  readonly build: (script: TurnScript, situation: CheckSituation) => RunnerParts | Promise<RunnerParts>;
  readonly verdicts: CheckVerdictKinds;
  readonly ownRuleQuestions?: () => number;
};

function expectedVerdict(kind: RunnerVerdict['kind']): unknown {
  return kind === 'ok' ? { kind } : { kind, message: expect.stringMatching(NON_EMPTY) };
}

export function agentRunnerContract(name: string, setUp: RunnerSetUp, request: () => TurnRequest): void {
  describe(`agent runner contract: ${name}`, () => {
    it('a turn that answers ends with the answer, in the session it started', async () => {
      const { runner } = await setUp.build({ kind: 'answers', text: 'done' }, 'ready');
      const host = new RecordingTurnHost();

      const end = await runner.start(request(), host, new AbortController().signal);

      expect(end).toEqual({ kind: 'ended', session: host.sessions[0], text: 'done' });
    });

    it('a fresh request starts a new session, not the session it names', async () => {
      const { runner } = await setUp.build({ kind: 'answers', text: 'done' }, 'ready');
      const host = new RecordingTurnHost();

      const end = await runner.start({ ...request(), session: EARLIER_SESSION, start: 'fresh' }, host, new AbortController().signal);

      expect([end.session, ...host.sessions]).not.toContain(EARLIER_SESSION);
    });

    it('a tool call reaches the host by its kind before the turn ends', async () => {
      const { runner } = await setUp.build({ kind: 'calls', call: 'shell', text: 'done' }, 'ready');
      const host = new RecordingTurnHost();

      await host.recordEnd(runner.start(request(), host, new AbortController().signal));

      expect(host.events).toEqual(['call: shell', 'end: ended']);
    });

    it('a call the host answers with ask goes to the human once', async () => {
      const { runner } = await setUp.build({ kind: 'calls', call: 'shell', text: 'done' }, 'ready');
      const host = new RecordingTurnHost({ verdict: ASK });

      await runner.start(request(), host, new AbortController().signal);

      expect(host.asked.map((questions) => questions.length)).toEqual([1]);
    });

    it('an interrupt ends the turn interrupted, in its session', async () => {
      const { runner } = await setUp.build({ kind: 'works' }, 'ready');
      const controller = new AbortController();
      const host = new RecordingTurnHost({ onSession: () => controller.abort(INTERRUPT) });

      const end = await runner.start(request(), host, controller.signal);

      expect(end).toEqual({ kind: 'interrupted', session: host.sessions[0] });
    });

    it('a hang-up ends the turn aborted by the hang-up', async () => {
      const { runner } = await setUp.build({ kind: 'works' }, 'ready');
      const controller = new AbortController();
      const host = new RecordingTurnHost({ onSession: () => controller.abort(HANG_UP) });

      const end = await runner.start(request(), host, controller.signal);

      expect(end).toEqual({ kind: 'aborted', session: host.sessions[0], by: 'hang-up' });
    });

    it('a runner that breaks ends the turn failed', async () => {
      const { runner } = await setUp.build({ kind: 'breaks' }, 'ready');

      const end = await runner.start(request(), new RecordingTurnHost(), new AbortController().signal);

      expect(end.kind).toBe('failed');
    });

    const ownRuleQuestions = setUp.ownRuleQuestions;
    if (ownRuleQuestions !== undefined) {
      it('a tool call the host defers reaches the host by its kind, at each moment it asks, before the turn ends', async () => {
        const { runner } = await setUp.build({ kind: 'calls', call: 'shell', text: 'done' }, 'ready');
        const host = new RecordingTurnHost({ verdict: DEFER });

        await host.recordEnd(runner.start(request(), host, new AbortController().signal));

        expect([...new Set(host.events)]).toEqual(['call: shell', 'end: ended']);
      });

      it("a call the host defers goes to the human once, through the runner's own rules", async () => {
        const { runner } = await setUp.build({ kind: 'calls', call: 'shell', text: 'done' }, 'ready');
        const host = new RecordingTurnHost({ verdict: DEFER });

        await runner.start(request(), host, new AbortController().signal);

        expect({ host: host.asked.length, ownRules: ownRuleQuestions() }).toEqual({ host: 0, ownRules: 1 });
      });
    }

    it.each(SITUATIONS)('the runner check gives the verdict kind its set-up names for the situation %s, with a message unless ok', async (situation) => {
      const { check } = await setUp.build({ kind: 'answers', text: 'done' }, situation);

      const verdict = await check.check();

      expect(verdict).toEqual(expectedVerdict(setUp.verdicts[situation]));
    });
  });
}
