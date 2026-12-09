import { describe, expect, it } from 'vitest';
import { policyPlace } from '../../adapters/call-target-facts/call-policy.fixture.ts';
import { answering, fakeRun, launchActor, step } from '../../adapters/coding-agent/launch-run.fixture.ts';
import { developerProfile, launchPolicy } from '../../adapters/coding-agent/launch-policy.fixture.ts';
import { stubBox } from '../../adapters/coding-agent/stub-claude.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { turnRunners } from './turn-runners.ts';
import { wiringAdapters } from './wiring-adapters.ts';

describe('turn runners', { timeout: PROCESS_TEST_MS }, () => {
  it('runner choice: a profile on the Mastra agent runner goes to the model agent launch, which refuses a builder', async () => {
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), runner: 'mastra-agent', credentials: {} })) });
    const runners = turnRunners(await wiringAdapters());

    const outcome = await launchActor(run, step('/tmp'), {}, runners);

    expect(outcome).toMatchObject({ kind: 'failed', reason: expect.stringContaining('the Mastra agent runner does not run the developer') });
  });

  it('runner choice: a profile on the Claude runner starts the coding agent program', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    const runners = turnRunners(await wiringAdapters());

    await launchActor(run, step(box.folder), {}, runners);

    expect(box.text()).not.toBe('');
  });
});
