import { describe, expect, it } from 'vitest';
import { policyPlace } from '../actor-callbacks/callback-run.fixture.ts';
import { developerProfile, launchPolicy } from '../actor-profiles/launch-policy.fixture.ts';
import { stubBox } from '../adapters/coding-agent/stub-claude.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { answering, fakeRun, step } from './launch-run.fixture.ts';
import { BUILDERS_REFUSED } from './model-agent-launch.ts';
import { launchActor } from './runner-choice.ts';

describe('runner choice', { timeout: PROCESS_TEST_MS }, () => {
  it('runner choice: a profile on the Mastra agent runner goes to the model agent launch, which refuses a builder', async () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), runner: 'mastra-agent', credentials: {} })) });

    const outcome = await launchActor(run, step('/tmp'));

    expect(outcome).toMatchObject({ kind: 'failed', reason: BUILDERS_REFUSED });
  });

  it('runner choice: a profile on the Claude runner starts the coding agent program', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });

    await launchActor(run, step(box.folder));

    expect(box.text()).not.toBe('');
  });
});
