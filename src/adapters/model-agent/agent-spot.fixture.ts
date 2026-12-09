import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MastraModelConfig } from '@mastra/core/llm';
import { onTestFinished } from 'vitest';
import { callbackRun } from '../../processes/spec-flow/operators/callback-run.fixture.ts';
import { callJudgeOf, SYSTEM_CALL_FACTS } from '../call-target-facts/call-policy.fixture.ts';
import { inboxOf } from '../../core/process-engine/operators/words-inbox.fixture.ts';
import { developerProfile } from '../coding-agent/launch-policy.fixture.ts';
import type { AgentProfile } from '../../core/process-engine/values/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { agentTmpFolder } from './local-agent-sandbox.ts';
import type { MastraAgentHost, MastraAgentLaunch } from './mastra-agent-runner.ts';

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

export function profileOf(kind: 'local' | 'docker' = 'local'): AgentProfile {
  const profile = developerProfile();
  return { ...profile, name: 'researcher', runner: 'mastra-agent', sandbox: { ...profile.sandbox, kind } };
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
    host: { model: () => model, stateFolder: spot.state, ...options.host },
  };
}
