import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { describe, expect, it } from 'vitest';
import { type PolicyPlace, policyPlace } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { developerProfile, launchPolicy } from '#adapters/coding-agent/launch-policy.fixture.ts';
import { answering, type FakeRun, fakeRun } from '#adapters/coding-agent/launch-run.fixture.ts';
import { agentRunnerContract, type CheckSituation } from '#engine/io/agent-runner.contract.ts';
import type { TurnScript } from '#engine/io/agent-runner.fixture.ts';
import type { RunnerParts, TurnRequest } from '#engine/io';
import type { AgentProfile, ToolCallKind } from '#engine/values';
import { MemoryTextFiles } from '#lib/text-files/text-files.fixture.ts';
import { FLOW_SERVER_NAME } from '#processes/spec-flow/values';
import { ModelRunnerCheck, mastraTurnRunner } from './index.ts';
import { type ScriptedPart, type ScriptedTurn, standInModel } from './stand-in-model.fixture.ts';
import type { LaunchStep } from '#adapters/coding-agent/launch-run.fixture.ts';
import { modelLaunchParts, type TurnLaunch } from './model-launch.fixture.ts';
import { unisolatedSandbox } from './unisolated-sandbox.fixture.ts';
import { stepProfile } from '#processes/spec-flow/rules';

const AGENT_TEST_MS = 60_000;
const ROOT = '/install';
const PINNED = '1.87.0';
const INSTALLED: Readonly<Record<CheckSituation, string | undefined>> = { ready: PINNED, outdated: '1.86.4', missing: undefined };
const SHELL_CALL: ScriptedPart = { tool: WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND, input: { command: 'git tag zz-built' } };
const CALLS: Partial<Record<ToolCallKind, ScriptedPart>> = { shell: SHELL_CALL };
const OWNER = 'researcher';
const PERMISSION_ASKED = 'permission asked: ';

type BuiltTurn = { readonly launch: TurnLaunch; readonly place: PolicyPlace; readonly run: FakeRun };

function turnsOf(script: TurnScript): readonly ScriptedTurn[] {
  if (script.kind === 'answers') return [[{ text: script.text }]];
  if (script.kind === 'works') return ['holds'];
  if (script.kind === 'breaks') return ['breaks'];
  const call = CALLS[script.call];
  if (call === undefined) throw new Error(`the stand-in model has no call of the kind ${script.call}`);
  return [[call], [{ text: script.text }]];
}

function installedFiles(installed: string | undefined): MemoryTextFiles {
  const files = new MemoryTextFiles();
  files.write(join(ROOT, 'package.json'), JSON.stringify({ dependencies: { '@mastra/core': PINNED } }));
  if (installed !== undefined) files.write(join(ROOT, 'node_modules', '@mastra/core', 'package.json'), JSON.stringify({ version: installed }));
  return files;
}

function worktreePlace(): PolicyPlace {
  const place = policyPlace(realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-model-turn-'))));
  const env = { PATH: process.env.PATH, HOME: place.home, GIT_CONFIG_NOSYSTEM: '1' };
  const gitIn = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Stand In', '-c', 'user.email=stand-in@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env, encoding: 'utf8' });
  gitIn(place.repository, 'init', '-q');
  gitIn(place.repository, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  gitIn(place.repository, 'worktree', 'add', '-q', '-b', 'ZZ-1', place.worktree);
  return place;
}

function modelProfile(): AgentProfile {
  return { ...developerProfile(), name: OWNER, runner: 'mastra-agent', toolServers: [], credentials: {} };
}

function builtTurn(turns: readonly ScriptedTurn[]): BuiltTurn {
  const place = worktreePlace();
  const standIn = standInModel(turns);
  const run = fakeRun('/Users/someone/.local/bin/claude', answering('deny'));
  const quiet = tool('quiet', 'Do nothing.', {}, async () => ({ content: [] }));
  Object.assign(run, {
    policy: launchPolicy(place, modelProfile),
    mastraAgent: { model: () => standIn.model, stateFolder: join(place.home, 'state'), localSandbox: unisolatedSandbox },
    actorServer: () => createSdkMcpServer({ name: FLOW_SERVER_NAME, tools: [quiet] }),
  });
  const step: LaunchStep = { owner: OWNER, noteActor: OWNER, role: 'actor', step: 'work', cwd: place.worktree, prompt: 'Say done.' };
  const profile = stepProfile(run.policy, { ...step, specId: run.specId });
  return { launch: { run, step, profile, ended: () => {} }, place, run };
}

const turns: BuiltTurn[] = [];

function built(script: TurnScript, situation: CheckSituation): RunnerParts {
  const turn = builtTurn(turnsOf(script));
  turns.push(turn);
  return { runner: mastraTurnRunner(turn.launch, modelLaunchParts(turn.launch)), check: new ModelRunnerCheck(installedFiles(INSTALLED[situation]), ROOT) };
}

function lastTurn(): BuiltTurn {
  const turn = turns.at(-1);
  if (turn === undefined) throw new Error('no runner was built before its request');
  return turn;
}

function permissionQuestions(): number {
  return lastTurn().run.lines.filter((line) => line.includes(PERMISSION_ASKED)).length;
}

function lastRequest(): TurnRequest {
  const turn = lastTurn();
  return { step: turn.launch.step.step, cwd: turn.place.worktree, prompt: 'Say done.', profile: turn.launch.profile, launch: 'judged', skills: [], start: 'first' };
}

describe('model runner', { timeout: AGENT_TEST_MS }, () => {
  agentRunnerContract('mastraTurnRunner', { build: built, verdicts: { ready: 'ok', outdated: 'refused', missing: 'refused' }, ownRuleQuestions: permissionQuestions }, lastRequest);

  it('model runner check: an installed version newer than the pin gives a warning', async () => {
    const check = new ModelRunnerCheck(installedFiles('1.87.3'), ROOT);

    const verdict = await check.check();

    expect(verdict).toEqual({ kind: 'warning', message: `warning: @mastra/core 1.87.3 is newer than the version package.json pins, ${PINNED}` });
  });
});
