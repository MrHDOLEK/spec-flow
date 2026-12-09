import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookCallback, HookInput, McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { type CallbackRun, callbackRun } from '../processes/spec-flow/operators/callback-run.fixture.ts';
import { callJudgeOf, type PolicyPlace, policyPlace } from '../adapters/call-target-facts/call-policy.fixture.ts';
import { launchCallbacks } from '../adapters/coding-agent/index.ts';
import { ActorProcesses } from '../adapters/coding-agent/index.ts';
import { LaunchLog } from '../adapters/coding-agent/index.ts';
import type { KeyedParts, ProcessDefinition } from '../core/process-engine/api/index.ts';
import type { PermissionSettings } from '../core/process-engine/values/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { ScriptedTerminal, scriptedLaunch } from './actor-script.fixture.ts';
import type { FakeFlowRecord } from './flow-record.fixture.ts';
import { type LocalRunControl, type LocalRunEngine, localRunControl } from '../command-line/start-up/index.ts';
import { standInRunDeps } from './run-deps.fixture.ts';
import { SpecRunEngine } from '../processes/spec-flow/operators/index.ts';
import type { SpecPlace, SpecTraits } from '../processes/spec-flow/values/index.ts';
import { memoryRunStore } from '../processes/spec-flow/storage/run-store.fixture.ts';
import type { RunSnapshot } from '../processes/spec-flow/values/index.ts';
import { launchedRunners } from '../command-line/start-up/launched-runners.fixture.ts';
import type { LaunchStep } from '../command-line/start-up/index.ts';

export type SpecFlowCopy = ProcessDefinition<SpecPlace, SpecTraits>;

export type LegacyEngine = { control: LocalRunControl; engine: LocalRunEngine; launches: LaunchStep[]; launchLog: string; cleanUp(): void };

export type LegacyOptions = { terminal?: ScriptedTerminal; permissions?: PermissionSettings; keyedParts?: KeyedParts };

export function legacyEngine(record: FakeFlowRecord, definition: SpecFlowCopy, snapshot: RunSnapshot, options: LegacyOptions = {}): LegacyEngine {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-scenario-'));
  const control = localRunControl(
    {
      record,
      store: memoryRunStore(),
      terminal: options.terminal ?? new ScriptedTerminal(),
      processes: new ActorProcesses(),
      launchLog: new LaunchLog(join(folder, 'launch.log'), new SecretRedactor()),
      env: {},
      claudePath: '',
      actorServer: () => ({}) as McpServerConfig,
      permissionMinutes: 10,
      stallMinutes: 30,
      today: () => '2026-12-08',
      ...standInRunDeps(folder),
      permissions: options.permissions,
      uid: 501,
      definition,
      keyedParts: options.keyedParts,
    },
    snapshot,
  );
  const launches: LaunchStep[] = [];
  const engine = new SpecRunEngine({
    control,
    specText: async () => record.specText(),
    worktrees: { ensure: async (slice) => join(folder, slice), removeJoined: async (slices) => ({ removed: slices, kept: [] }) },
    runners: launchedRunners(scriptedLaunch(record, launches)),
  });
  return { control, engine, launches, launchLog: join(folder, 'launch.log'), cleanUp: () => rmSync(folder, { recursive: true, force: true }) };
}

export async function finishedNotes(record: FakeFlowRecord, actors: readonly string[]): Promise<void> {
  for (const actor of actors) {
    await record.openNote(actor, 'hard', actor);
    for (const line of ['work started', 'work written', 'critique settled', 'feedback written']) await record.noteLog(actor, line);
  }
}

export type BeforeCall = { run: CallbackRun; place: PolicyPlace; decide(tool: string, input: Record<string, unknown>): Promise<unknown> };

export function beforeCall(definition: SpecFlowCopy, mode: string): BeforeCall {
  const run = callbackRun('never');
  const place = policyPlace();
  const callbacks = launchCallbacks({
    run,
    step: { owner: 'developer', noteActor: 'developer', role: 'actor', step: 'work' },
    policy: callJudgeOf(place),
    sessionId: () => 's-1',
    permissionMinutes: 10,
    written: () => [],
    mode,
    definition,
  });
  const hook = callbacks.hooks.PreToolUse?.[0]?.hooks[0] as HookCallback;
  const decide = (tool: string, input: Record<string, unknown>) => {
    const asked: HookInput = { session_id: 's-1', transcript_path: '/tmp/t.jsonl', cwd: '/tmp', tool_use_id: 'toolu-1', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input };
    return hook(asked, 'toolu-1', { signal: new AbortController().signal });
  };
  return { run, place, decide };
}
