import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { policyPlace } from '../call-target-facts/call-policy.fixture.ts';
import { hookedBox } from './hooked-claude.fixture.ts';
import { developerProfile, launchPolicy } from './launch-policy.fixture.ts';
import { answering, fakeRun, standInHost, step } from './launch-run.fixture.ts';
import type { TurnHost, TurnRequest } from '../../core/process-engine/io/index.ts';
import type { AgentProfile, TurnStop } from '../../core/process-engine/values/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { CodingAgentRunner } from './coding-agent-runner.ts';
import { stubBox } from './stub-claude.fixture.ts';
import type { ActorOutcome } from '../../processes/spec-flow/values/index.ts';
import type { LaunchRun, TurnLaunch } from './launch-run.fixture.ts';
import { stepProfile } from '../../processes/spec-flow/rules/index.ts';

const INTERRUPT: TurnStop = { kind: 'interrupt' };
const HUMAN_AWAY: TurnStop = { kind: 'abort', by: 'execution-stop' };
const EXIT_WAIT_MS = 5_000;
const EXIT_POLL_MS = 25;
const SUSPEND_MARK = 'run suspended: ';
const FAILED_MARK = 'failed';

async function childrenGone(run: LaunchRun): Promise<number> {
  const end = Date.now() + EXIT_WAIT_MS;
  while (run.processes.children().length > 0 && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, EXIT_POLL_MS));
  return run.processes.children().length;
}

type HookAnswer = { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };

type Launched = { launch: TurnLaunch; request: TurnRequest; outcome(): ActorOutcome | undefined };

function launched(run: LaunchRun, cwd: string): Launched {
  const turn = step(cwd);
  const profile = stepProfile(run.policy, { ...turn, specId: run.specId });
  let outcome: ActorOutcome | undefined;
  const launch: TurnLaunch = {
    run,
    step: turn,
    profile,
    ended: (ended) => {
      outcome = ended;
    },
  };
  const request: TurnRequest = { step: turn.step, cwd, prompt: turn.prompt, profile, launch: 'ask-each', skills: [], start: 'first' };
  return { launch, request, outcome: () => outcome };
}

async function hookAnswer(call: (secrets: string) => Record<string, unknown>, limits: (secrets: string) => Partial<AgentProfile>): Promise<HookAnswer | undefined> {
  const box = hookedBox();
  const place = policyPlace();
  const secrets = join(place.home, 'secrets');
  const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'hooked', STUB_CALL: JSON.stringify(call(secrets)) });
  const profile: AgentProfile = { ...developerProfile(), credentials: {}, ...limits(secrets) };
  Object.assign(run, { policy: launchPolicy(place, () => profile) });
  const { launch, request } = launched(run, place.worktree);

  await new CodingAgentRunner(launch).start(request, standInHost(launch.step, undefined), new AbortController().signal);

  return box.entries().find((entry) => 'hook' in entry)?.hook as HookAnswer | undefined;
}

describe('launched coding turn', { timeout: PROCESS_TEST_MS }, () => {
  it('profile limits: the runner refuses a call of a tool that the profile denies', async () => {
    const answer = await hookAnswer(() => ({ command: 'ls' }), () => ({ deny: ['Bash'] }));

    expect(answer?.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('a deny rule: Bash') });
  });

  it('profile limits: the runner refuses a call that reads a path the profile denies', async () => {
    const answer = await hookAnswer(
      (secrets) => ({ command: `cat ${secrets}/key` }),
      (secrets) => ({ sandbox: { ...developerProfile().sandbox, denyRead: [secrets] } }),
    );

    expect(answer?.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('a secret path: ') });
  });

  it('interrupt: an interrupt through the abort signal ends the turn interrupted and reports the interrupted outcome', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'silent' });
    const { launch, request, outcome } = launched(run, box.folder);
    const controller = new AbortController();
    const host: TurnHost = { ...standInHost(launch.step, undefined), sessionStarted: () => controller.abort(INTERRUPT) };

    const end = await new CodingAgentRunner(launch).start(request, host, controller.signal);

    expect([end, outcome()]).toEqual([
      { kind: 'interrupted', session: 'stub-session-1' },
      { kind: 'interrupted', sessionId: 'stub-session-1', text: '' },
    ]);
  });

  it('away: an away abort after the run suspends ends the turn stopped and suspended, writes one suspend line and no failed line, leaves no child process and writes the launch log end line', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, STUB_MODE: 'silent' });
    const { launch, request, outcome } = launched(run, box.folder);
    const controller = new AbortController();
    const host: TurnHost = {
      ...standInHost(launch.step, undefined),
      sessionStarted: () => {
        void run.suspend(launch.step.noteActor, { stop: 'clarify', detail: 'the owner is away' });
        controller.abort(HUMAN_AWAY);
      },
    };

    const end = await new CodingAgentRunner(launch).start(request, host, controller.signal);

    const log = readFileSync(run.launchLog.path, 'utf8').trimEnd().split('\n');
    const lines = { suspended: run.lines.filter((line) => line.includes(SUSPEND_MARK)), failed: run.lines.filter((line) => line.includes(FAILED_MARK)) };
    expect([end, outcome()?.kind, lines, await childrenGone(run), log.at(-1)]).toEqual([
      { kind: 'stopped', session: 'stub-session-1', stop: 'clarify' },
      'suspended',
      { suspended: ['developer: run suspended: clarify: the owner is away'], failed: [] },
      0,
      expect.stringMatching(/ end spec=ZZ-1 session=stub-session-1 cost=none$/),
    ]);
  });
});
