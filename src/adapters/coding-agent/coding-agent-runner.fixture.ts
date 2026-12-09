import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { answering, type FakeRun, fakeRun, step } from './launch-run.fixture.ts';
import type { TurnRequest } from '../../core/process-engine/io/index.ts';
import { CodingAgentRunner } from './coding-agent-runner.ts';
import { type StubBox, stubBox } from './stub-claude.fixture.ts';
import type { ActorOutcome } from '../../processes/spec-flow/values/index.ts';
import type { TurnLaunch } from './launch-run.fixture.ts';
import { stepProfile } from '../../processes/spec-flow/rules/index.ts';

export function workFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-turn-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

export type StubbedRunner = {
  readonly runner: CodingAgentRunner;
  readonly box: StubBox;
  readonly run: FakeRun;
  request(cwd: string, choices?: Partial<TurnRequest>): TurnRequest;
  outcome(): ActorOutcome | undefined;
};

export function stubbedRunner(stub: Readonly<Record<string, string>> = {}): StubbedRunner {
  const box = stubBox('protocol');
  const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log, ...stub });
  const turn = step(box.folder);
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
  return {
    runner: new CodingAgentRunner(launch),
    box,
    run,
    request: (cwd, choices = {}) => ({ step: turn.step, cwd, prompt: 'Say done.', profile, launch: 'ask-each', skills: [], start: 'first', ...choices }),
    outcome: () => outcome,
  };
}
