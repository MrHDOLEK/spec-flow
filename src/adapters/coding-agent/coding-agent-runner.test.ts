import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agentRunnerContract, type CheckSituation } from '../../core/process-engine/io/agent-runner.contract.ts';
import { RecordingTurnHost, type TurnScript } from '../../core/process-engine/io/agent-runner.fixture.ts';
import { HandOffGuard, handOffMarkingHost } from '../../core/process-engine/operators/index.ts';
import type { CallVerdict, ContextLimitEnd, LaunchLevel, MeterEvent, SessionStart, ToolCallKind, TurnEnd } from '../../core/process-engine/values/index.ts';
import { WRITE_HAND_OFF } from '../../core/process-engine/values/index.ts';
import type { ActorProcesses } from './actor-processes.ts';
import { codingTurn, stubbedRunner, workFolder } from './coding-agent-runner.fixture.ts';
import { CodingAgentCheck, type ContextWatch } from './index.ts';

const EXPECTED_VERSION = '2.1.337';
const VERSION_LINES: Readonly<Record<CheckSituation, string | undefined>> = {
  ready: `${EXPECTED_VERSION} (Claude Code)`,
  outdated: '2.1.300 (Claude Code)',
  missing: undefined,
};
const TOOL_OF_KIND: Readonly<Record<ToolCallKind, string>> = {
  read: 'Read',
  write: 'Write',
  shell: 'Bash',
  fetch: 'WebFetch',
  'agent-tool': 'mcp__notes__read',
  other: 'Task',
};
const SCRIPTED_SESSION = 'stub-session-1';
const SECRET = `ghp_${'a'.repeat(36)}`;
const ASK: CallVerdict = { kind: 'ask', source: 'rule' };
const DEFER: CallVerdict = { kind: 'defer' };
const AT_LIMIT: MeterEvent = { at: new Date(0), owner: 'writer', actor: 'writer', usedTokens: 160_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true };
const started: ActorProcesses[] = [];

afterAll(async () => {
  await Promise.all(started.splice(0).map((processes) => processes.endAll(0)));
});

function stubMode(script: TurnScript): Record<string, string> {
  if (script.kind === 'answers') return { STUB_MODE: 'plain', STUB_TEXT: script.text };
  if (script.kind === 'calls') return { STUB_MODE: 'calls', STUB_TOOL: TOOL_OF_KIND[script.call], STUB_TEXT: script.text };
  return { STUB_MODE: script.kind === 'works' ? 'silent' : 'breaks' };
}

function versionedClaude(folder: string, situation: CheckSituation): string {
  const path = join(folder, 'claude-version');
  const line = VERSION_LINES[situation];
  if (line === undefined) return path;
  writeFileSync(path, `#!/bin/sh\necho '${line}'\n`);
  chmodSync(path, 0o755);
  return path;
}

function stubbed(...choices: Parameters<typeof stubbedRunner>) {
  const built = stubbedRunner(...choices);
  started.push(built.processes);
  return built;
}

function argvOf(entries: Record<string, unknown>[]): string[] {
  return (entries.find((entry) => 'argv' in entry)?.argv ?? []) as string[];
}

function settingsOf(argv: readonly string[]): unknown {
  const flag = argv.indexOf('--settings');
  return JSON.parse(argv[flag + 1] ?? 'null');
}

function endingWatch(ending: ContextLimitEnd): (start: SessionStart, endTurn: () => void) => ContextWatch {
  return (_start, endTurn) => ({
    stream: (event) => {
      if (event.type === 'system' && event.subtype === 'init') endTurn();
    },
    refusal: () => undefined,
    message: () => undefined,
    ending: () => ending,
  });
}

function sentGuard(graceCalls: number): HandOffGuard {
  const guard = new HandOffGuard({ name: 'writer', tools: new Set([WRITE_HAND_OFF]), graceCalls, start: 'first', raiser: { raise: () => undefined } });
  guard.metered(AT_LIMIT);
  guard.message();
  return guard;
}

function guardWatch(guard: HandOffGuard): () => ContextWatch {
  return () => ({
    stream: () => undefined,
    refusal: (tool) => {
      const verdict = guard.decide(tool);
      return verdict.kind === 'deny' ? verdict.reason : undefined;
    },
    message: () => guard.message(),
    ending: () => guard.ending(),
  });
}

agentRunnerContract(
  'CodingAgentRunner',
  {
    build: (script, situation) => {
      const { runner, box } = stubbed({ stub: stubMode(script) });
      return { runner, check: new CodingAgentCheck(versionedClaude(box.folder, situation), EXPECTED_VERSION) };
    },
    verdicts: { ready: 'ok', outdated: 'refused', missing: 'refused' },
  },
  () => codingTurn(workFolder()),
);

describe('coding agent runner', () => {
  it.each([
    ['ask-each', 'default'],
    ['judged', 'auto'],
    ['unchecked', 'bypassPermissions'],
  ] as const)('a turn at the launch level %s starts the coding agent in the mode %s', async (launch: LaunchLevel, mode) => {
    const { runner, box } = stubbed();

    await runner.start(codingTurn(workFolder(), { launch }), new RecordingTurnHost(), new AbortController().signal);

    expect(argvOf(box.entries())).toContain(`--permission-mode=${mode}`);
  });

  it('each turn loads only the skills its request names', async () => {
    const { runner, box } = stubbed();

    await runner.start(codingTurn(workFolder(), { skills: ['spec-flow'] }), new RecordingTurnHost(), new AbortController().signal);
    await runner.start(codingTurn(workFolder(), { skills: [] }), new RecordingTurnHost(), new AbortController().signal);

    expect(box.entries().filter((entry) => 'skills' in entry).map((entry) => entry.skills)).toEqual([['spec-flow'], []]);
  });

  it.each([
    ['first', 'session-7'],
    ['go-on', 'session-7'],
    ['fresh', SCRIPTED_SESSION],
  ] as const)('a turn that starts %s with a known session ends in the session %s', async (start: SessionStart, session) => {
    const { runner } = stubbed();

    const end = await runner.start(codingTurn(workFolder(), { start, session: 'session-7' }), new RecordingTurnHost(), new AbortController().signal);

    expect(end).toEqual({ kind: 'ended', session, text: 'done' });
  });

  it.each([
    [{ kind: 'restart' }, 'restart'],
    [{ kind: 'hand-off', name: 'writer', written: true, next: 'fresh' }, 'written'],
    [{ kind: 'hand-off', name: 'writer', written: false, next: 'ask' }, 'missing'],
  ] as const)('a turn its context watch ends at the limit with %o ends at the context limit with the hand-off %s', async (ending: ContextLimitEnd, handOff) => {
    const { runner } = stubbed({ stub: { STUB_MODE: 'silent' }, contextWatches: endingWatch(ending) });

    const end = await runner.start(codingTurn(workFolder()), new RecordingTurnHost(), new AbortController().signal);

    expect(end).toEqual({ kind: 'context-limit', session: SCRIPTED_SESSION, handOff });
  });

  it("a turn launches with the owner's author marks: no commit or pull request mark, no session link, no git instructions", async () => {
    const { runner, box } = stubbed();

    await runner.start(codingTurn(workFolder()), new RecordingTurnHost(), new AbortController().signal);

    expect(settingsOf(argvOf(box.entries()))).toMatchObject({
      attribution: { commit: '', pr: '', sessionUrl: false },
      includeGitInstructions: false,
    });
  });

  it('a rejected usage limit in the stream aborts the turn by the usage limit', async () => {
    const { runner } = stubbed({ stub: { STUB_MODE: 'rate-limit' } });

    const end: TurnEnd = await runner.start(codingTurn(workFolder()), new RecordingTurnHost(), new AbortController().signal);

    expect(end).toEqual({ kind: 'aborted', session: SCRIPTED_SESSION, by: 'usage-limit' });
  });

  it('the question for a call the host asks about shows its input redacted', async () => {
    const { runner } = stubbed({ stub: { STUB_MODE: 'calls', STUB_TOOL: 'Bash', STUB_INPUT: JSON.stringify({ command: `echo ${SECRET}` }) } });
    const host = new RecordingTurnHost({ verdict: ASK });

    await runner.start(codingTurn(workFolder()), host, new AbortController().signal);

    expect(host.asked.flat().map((question) => question.ownerText)).toEqual(['Bash: echo [secret: ghp_]']);
  });

  it('context hand-off: after the hand-off message a grace call that the runner asks the host about twice counts once and passes', async () => {
    const guard = sentGuard(1);
    const { runner, box } = stubbed({ stub: { STUB_MODE: 'judged-twice', STUB_TOOL: 'Bash' }, contextWatches: guardWatch(guard) });
    const host = new RecordingTurnHost({ verdicts: { 'before-call': DEFER } });

    await runner.start(codingTurn(workFolder()), handOffMarkingHost(host, guard), new AbortController().signal);

    expect(box.entries().find((entry) => 'permission' in entry)).toMatchObject({ permission: { behavior: 'allow' } });
  });
});
