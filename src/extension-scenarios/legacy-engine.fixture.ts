import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookCallback, HookInput, McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { type CallbackRun, callbackRun, callPolicy, type PolicyPlace, policyPlace } from '../actor-callbacks/callback-run.fixture.ts';
import { launchCallbacks } from '../adapters/coding-agent/index.ts';
import type { ActorStep } from '../actor-launch/actor-launch.ts';
import { ActorProcesses } from '../adapters/coding-agent/index.ts';
import { LaunchLog } from '../adapters/coding-agent/index.ts';
import type { KeyedParts, ProcessDefinition } from '../core/process-engine/api/index.ts';
import type { PermissionSettings } from '../core/process-engine/values/index.ts';
import { SecretRedactor } from '../lib/secret-redaction/index.ts';
import { ScriptedTerminal, scriptedLaunch } from '../mastra/workflows/actor-script.fixture.ts';
import type { FakeFlowRecord } from '../mastra/workflows/flow-record.fixture.ts';
import { RunControl } from '../mastra/workflows/run-control.ts';
import { standInRunDeps } from '../mastra/workflows/run-deps.fixture.ts';
import { SpecRunEngine } from '../mastra/workflows/run-engine.ts';
import type { RunSnapshot } from '../mastra/workflows/run-store.ts';
import { MemoryRunStore } from '../mastra/workflows/run-store.ts';
import type { SpecPlace, SpecTraits } from '../processes/spec-flow/values/index.ts';

export type SpecFlowCopy = ProcessDefinition<SpecPlace, SpecTraits>;

export type LegacyEngine = { control: RunControl; engine: SpecRunEngine; launches: ActorStep[]; launchLog: string; cleanUp(): void };

export type LegacyOptions = { terminal?: ScriptedTerminal; permissions?: PermissionSettings; keyedParts?: KeyedParts };

export function legacyEngine(record: FakeFlowRecord, definition: SpecFlowCopy, snapshot: RunSnapshot, options: LegacyOptions = {}): LegacyEngine {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-scenario-'));
  const control = new RunControl(
    {
      record,
      store: new MemoryRunStore(),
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
  const launches: ActorStep[] = [];
  const engine = new SpecRunEngine({
    control,
    specText: async () => record.specText(),
    worktrees: { ensure: async (slice) => join(folder, slice), removeJoined: (slices) => ({ removed: slices, kept: [] }) },
    launch: scriptedLaunch(record, launches),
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
    policy: callPolicy(place),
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
