import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { describe, expect, it } from 'vitest';
import { policyPlace } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { developerProfile, launchPolicy } from '#adapters/coding-agent/launch-policy.fixture.ts';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/values';
import type { AgentProfile } from '#engine/values';
import { stubBox } from '#adapters/coding-agent/stub-claude.fixture.ts';
import { standInModel } from './stand-in-model.fixture.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { answering, fakeRun, meteredObservation, step } from '#adapters/coding-agent/launch-run.fixture.ts';
import { launchActor } from './model-launch.fixture.ts';
import { BUILDERS_REFUSED } from './model-agent-launch.ts';
import { unisolatedSandbox } from './unisolated-sandbox.fixture.ts';

function linkedRoot(): string {
  const link = join(mkdtempSync(join(tmpdir(), 'spec-run-link-')), 'linked');
  symlinkSync(mkdtempSync(join(tmpdir(), 'spec-run-real-')), link);
  return link;
}

describe('launch', { timeout: PROCESS_TEST_MS }, () => {
  it('mastra agent: the call policy places {tmp} at the agent tmp, under a linked temp folder', async () => {
    const place = policyPlace(linkedRoot());
    const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.com', ...args], { cwd, encoding: 'utf8' });
    gitIn(place.repository, 'init', '-q');
    gitIn(place.repository, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
    gitIn(place.repository, 'worktree', 'add', '-q', '-b', 'ZZ-1', place.worktree);
    const state = join(place.home, 'state');
    const agentTmp = () => join(state, 'agent-tmp', readdirSync(join(state, 'agent-tmp'))[0] ?? '');
    const standIn = standInModel([() => [{ tool: WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE, input: { path: join(agentTmp(), 'note.txt'), content: 'x' } }], [{ text: 'done' }]]);
    const profile: AgentProfile = { ...developerProfile(), name: 'researcher', runner: 'mastra-agent', toolServers: [], credentials: {} };
    const quiet = tool('quiet', 'Do nothing.', {}, async () => ({ content: [] }));
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    Object.assign(run, { policy: launchPolicy(place, () => profile), mastraAgent: { model: () => standIn.model, stateFolder: state, localSandbox: unisolatedSandbox }, actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [quiet] }) });
    const outcome = await launchActor(run, { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work', cwd: place.worktree, prompt: 'Note it.' });
    expect(outcome).toMatchObject({ kind: 'ended' });
    expect(run.lines.filter((line) => line.includes('permission asked') || line.includes('denied'))).toEqual([]);
    expect(JSON.stringify(standIn.prompts)).toContain('note.txt');
    expect(readdirSync(join(state, 'agent-tmp'))).toEqual([]);
  });

  it("telemetry: a Mastra agent's model span carries the context reading of its own spec, under a linked temp folder", async () => {
    const place = policyPlace(linkedRoot());
    const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.com', ...args], { cwd, encoding: 'utf8' });
    gitIn(place.repository, 'init', '-q');
    gitIn(place.repository, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
    gitIn(place.repository, 'worktree', 'add', '-q', '-b', 'ZZ-1', place.worktree);
    const standIn = standInModel([[{ text: 'done' }]]);
    const profile: AgentProfile = { ...developerProfile(), name: 'researcher', runner: 'mastra-agent', toolServers: [], credentials: {} };
    const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
    const metered = meteredObservation('researcher');
    const quiet = tool('quiet', 'Do nothing.', {}, async () => ({ content: [] }));
    Object.assign(run, {
      observation: metered.observation,
      policy: launchPolicy(place, () => profile),
      mastraAgent: { model: () => standIn.model, stateFolder: join(place.home, 'state'), localSandbox: unisolatedSandbox },
      actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [quiet] }),
    });
    try {
      const outcome = await launchActor(run, { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work', cwd: place.worktree, prompt: 'Say done.' });
      expect(outcome).toMatchObject({ kind: 'ended' });
      expect(await metered.modelContext()).toEqual([111_111]);
    } finally {
      await metered.close();
    }
  });

  it('mastra agent: refused for the developer', async () => {
    const box = stubBox('protocol');
    const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
    Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), runner: 'mastra-agent', credentials: {} })) });
    const outcome = await launchActor(run, step(box.folder));
    expect(outcome).toMatchObject({ kind: 'failed', reason: BUILDERS_REFUSED });
    expect(run.lines).toEqual([`developer: run refused: launch: ${BUILDERS_REFUSED}`]);
    expect(box.entries()).toEqual([]);
  });

  it('mastra agent: refused for the critic of the developer and of qa', async () => {
    for (const noteActor of ['developer', 'qa']) {
      const box = stubBox('protocol');
      const run = fakeRun(box.claude, answering('allow'), { STUB_LOG: box.log });
      Object.assign(run, { policy: launchPolicy(policyPlace(), () => ({ ...developerProfile(), name: 'critic', runner: 'mastra-agent', credentials: {} })) });
      const outcome = await launchActor(run, { ...step(box.folder), owner: noteActor, noteActor, role: 'critic', step: 'critique' });
      expect(outcome).toMatchObject({ kind: 'failed', reason: BUILDERS_REFUSED });
      expect(run.lines).toEqual([`${noteActor}: run refused: launch: ${BUILDERS_REFUSED}`]);
      expect(box.entries()).toEqual([]);
    }
  });
});
