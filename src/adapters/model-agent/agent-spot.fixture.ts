import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MastraModelConfig } from '@mastra/core/llm';
import { WORKSPACE_TOOLS } from '@mastra/core/workspace';
import { onTestFinished } from 'vitest';
import { callbackRun } from '#processes/spec-flow/operators/callback-run.fixture.ts';
import { callJudgeOf, SYSTEM_CALL_FACTS } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { inboxOf } from '#engine/operators/words-inbox.fixture.ts';
import { developerProfile } from '#adapters/coding-agent/launch-policy.fixture.ts';
import type { AgentProfile, RunnerEvent, SandboxKind } from '#engine/values';
import type { RunnerStep } from '#engine/io';
import { SecretRedactor } from '#lib/secret-redaction';
import { placedProfile } from '#processes/spec-flow/rules';
import { agentTmpFolder } from './local-agent-sandbox.ts';
import { type MastraAgentHost, type MastraAgentLaunch, mastraAgentRunner } from './mastra-agent-runner.ts';
import { type ScriptedPart, type ScriptedTurn, type StandInUsage, standInModel } from './stand-in-model.fixture.ts';
import { unisolatedSandbox } from './unisolated-sandbox.fixture.ts';

export type Spot = { root: string; home: string; main: string; worktree: string; state: string; tmp: string; notes: string };

export type SpotLaunchOptions = { run?: ReturnType<typeof agentRun>; host?: MastraAgentHost; servers?: MastraAgentLaunch['servers']; worktree?: string };

export function git(spot: Spot, cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: spot.home, GIT_CONFIG_NOSYSTEM: '1' } });
}

export function spotOf(): Spot {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-mastra-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const spot = {
    root,
    home: join(root, 'home'),
    main: join(root, 'repo'),
    worktree: join(root, 'repo-ZZ-1'),
    state: join(root, 'state'),
    tmp: join(root, 'tmp'),
    notes: join(root, 'notes'),
  };
  for (const folder of [spot.home, spot.main, spot.state, spot.tmp, spot.notes]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(spot.home, '.gitconfig'), '[user]\n\tname = Stand In\n\temail = stand-in@example.com\n[init]\n\tdefaultBranch = main\n');
  git(spot, spot.main, 'init', '-q');
  git(spot, spot.main, 'commit', '-q', '--allow-empty', '-m', 'chore: start');
  git(spot, spot.main, 'worktree', 'add', '-q', '-b', 'ZZ-1', spot.worktree);
  return spot;
}

export function profileOf(kind: SandboxKind = 'local'): AgentProfile {
  const profile = developerProfile();
  const kindFrom = kind === profile.sandbox.machineKind ? profile.sandbox.kindFrom : 'profile';
  return { ...profile, name: 'researcher', runner: 'mastra-agent', sandbox: { ...profile.sandbox, kind, kindFrom } };
}

export function agentRun(redactor = new SecretRedactor(), inbox = inboxOf({})) {
  return { ...callbackRun('allow'), specId: 'ZZ-1', redactor, inbox, suspended: () => undefined };
}

export function spotLaunch(spot: Spot, model: MastraModelConfig, options: SpotLaunchOptions = {}): MastraAgentLaunch & { run: ReturnType<typeof agentRun> } {
  const tmp = agentTmpFolder(spot.state, 'ZZ-1', 'researcher');
  return {
    run: options.run ?? agentRun(),
    home: spot.home,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: spot.home, KEPT: 'kept' },
    places: { '{tmp}': tmp, '{worktree}': options.worktree ?? spot.worktree, '{git}': join(spot.main, '.git'), '{repository}': spot.main, '{notes}': spot.notes },
    callPolicy: callJudgeOf({ home: spot.home, worktree: spot.worktree, repository: spot.main, tmp, notes: spot.notes }),
    facts: SYSTEM_CALL_FACTS,
    systemPrompt: 'You are a stand-in.',
    servers: options.servers ?? {},
    host: { model: () => model, stateFolder: spot.state, localSandbox: unisolatedSandbox, ...options.host },
  };
}

export type Agent = { run: ReturnType<typeof agentRun>; prompts: unknown[]; events: RunnerEvent[]; go: (profile?: AgentProfile) => ReturnType<ReturnType<typeof mastraAgentRunner>['run']> };

export type AgentOptions = SpotLaunchOptions & { usage?: StandInUsage };

export function agentOf(spot: Spot, turns: readonly ScriptedTurn[], options: AgentOptions = {}): Agent {
  const standIn = standInModel(turns, options.usage);
  const launch = spotLaunch(spot, standIn.model, options);
  const events: RunnerEvent[] = [];
  const runner = mastraAgentRunner(launch);
  const go = (profile = profileOf()) => {
    const placed = placedProfile(profile, launch.places, spot.home);
    const step: RunnerStep = { agentKey: 'researcher', stage: 'researcher', role: 'actor', step: 'work', cwd: spot.worktree, prompt: 'Do the work.', profile: placed };
    return runner.run(step, (event) => events.push(event), new AbortController().signal);
  };
  return { run: launch.run, prompts: standIn.prompts, events, go };
}

export function seen(prompts: unknown[]): string {
  return JSON.stringify(prompts);
}

export function shell(command: string): ScriptedPart {
  return { tool: WORKSPACE_TOOLS.SANDBOX.EXECUTE_COMMAND, input: { command } };
}
