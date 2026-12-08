import { join } from 'node:path';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { describe, expect, it } from 'vitest';
import { placedProfile } from '../../actor-profiles/profile-places.ts';
import { agentRunnerContract, type CheckSituation, turnRequest } from '../../core/process-engine/io/agent-runner.contract.ts';
import { RecordingTurnHost, type TurnScript } from '../../core/process-engine/io/agent-runner.fixture.ts';
import type { RunnerParts, TurnRequest } from '../../core/process-engine/io/index.ts';
import { HandOffGuard, handOffMarkingHost } from '../../core/process-engine/operators/index.ts';
import { type MeterEvent, type ToolCallKind, WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import { MemoryTextFiles } from '../../lib/text-files/text-files.fixture.ts';
import { profileOf, type Spot, spotLaunch, spotOf } from './agent-spot.fixture.ts';
import { type ModelTurnLaunch, ModelRunnerCheck, mastraTurnRunner } from './index.ts';
import { type ScriptedPart, type ScriptedTurn, standInModel } from './stand-in-model.fixture.ts';

const AGENT_TEST_MS = 60_000;
const ROOT = '/install';
const PINNED = '1.87.0';
const INSTALLED: Readonly<Record<CheckSituation, string | undefined>> = { ready: PINNED, outdated: '1.86.4', missing: undefined };
const SHELL_CALL: ScriptedPart = { tool: WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND, input: { command: 'true' } };
const CALLS: Partial<Record<ToolCallKind, ScriptedPart>> = { shell: SHELL_CALL };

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

function turnLaunch(spot: Spot, script: readonly ScriptedTurn[], extra: Partial<ModelTurnLaunch> = {}): ModelTurnLaunch {
  return { ...spotLaunch(spot, standInModel(script).model), owner: 'researcher', noteActor: 'researcher', ...extra };
}

function requestIn(spot: Spot): TurnRequest {
  const launch = spotLaunch(spot, standInModel([]).model);
  return turnRequest(spot.worktree, placedProfile(profileOf(), launch.places, spot.home));
}

function atLimit(): MeterEvent {
  return { at: new Date(0), owner: 'researcher', actor: 'researcher', usedTokens: 160_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true };
}

const spots: Spot[] = [];

function built(script: TurnScript, situation: CheckSituation): RunnerParts {
  const spot = spotOf();
  spots.push(spot);
  return { runner: mastraTurnRunner(turnLaunch(spot, turnsOf(script))), check: new ModelRunnerCheck(installedFiles(INSTALLED[situation]), ROOT) };
}

function lastRequest(): TurnRequest {
  const spot = spots.at(-1);
  if (spot === undefined) throw new Error('no runner was built before its request');
  return requestIn(spot);
}

describe('model runner', { timeout: AGENT_TEST_MS }, () => {
  agentRunnerContract('mastraTurnRunner', { build: built, verdicts: { ready: 'ok', outdated: 'refused', missing: 'refused' } }, lastRequest);

  it('model runner check: an installed version newer than the pin gives a warning', async () => {
    const check = new ModelRunnerCheck(installedFiles('1.87.3'), ROOT);

    const verdict = await check.check();

    expect(verdict).toEqual({ kind: 'warning', message: `warning: @mastra/core 1.87.3 is newer than the version package.json pins, ${PINNED}` });
  });

  it('context hand-off: the model runner hands the written text to the host and ends the turn at the context limit, written', async () => {
    const spot = spotOf();
    const guard = new HandOffGuard({ name: 'researcher', tools: new Set([WRITE_HAND_OFF]), graceCalls: 3, start: 'first', raiser: { raise: () => undefined } });
    guard.metered(atLimit());
    const runner = mastraTurnRunner(turnLaunch(spot, [[{ tool: WRITE_HAND_OFF, input: { text: 'the plan so far' } }], [{ text: 'done' }]], { handOff: guard }));
    const host = new RecordingTurnHost();

    const end = await runner.start(requestIn(spot), host, new AbortController().signal);

    expect({ end, handOffs: host.handOffs }).toEqual({ end: { kind: 'context-limit', session: host.sessions[0], handOff: 'written' }, handOffs: ['the plan so far'] });
  });

  it('context hand-off: after the hand-off message one grace call passes though the runner asks the host twice, and the next call is refused', async () => {
    const spot = spotOf();
    const guard = new HandOffGuard({ name: 'researcher', tools: new Set([WRITE_HAND_OFF]), graceCalls: 1, start: 'first', raiser: { raise: () => undefined } });
    guard.metered(atLimit());
    guard.message();
    const runner = mastraTurnRunner(turnLaunch(spot, [[SHELL_CALL], [SHELL_CALL], [{ text: 'done' }]], { handOff: guard }));
    const host = new RecordingTurnHost({ verdicts: { 'before-call': { kind: 'defer' } } });

    await runner.start(requestIn(spot), handOffMarkingHost(host, guard), new AbortController().signal);

    expect(host.events).toEqual(['call: shell', 'call: shell']);
  });
});
