import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { agentRunnerContract, type CheckSituation } from '../../core/process-engine/io/agent-runner.contract.ts';
import { RecordingTurnHost, type TurnScript } from '../../core/process-engine/io/agent-runner.fixture.ts';
import type { TurnRequest } from '../../core/process-engine/io/index.ts';
import type { CallVerdict, SessionStart, ToolCallKind } from '../../core/process-engine/values/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import type { ActorProcesses } from './actor-processes.ts';
import { type StubbedRunner, stubbedRunner, workFolder } from './coding-agent-runner.fixture.ts';
import { CodingAgentCheck } from './index.ts';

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
const PERMISSION_ASKED = 'permission asked: ';
const started: ActorProcesses[] = [];
const built: StubbedRunner[] = [];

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

function stubbed(stub: Readonly<Record<string, string>> = {}): StubbedRunner {
  const runner = stubbedRunner(stub);
  started.push(runner.run.processes);
  built.push(runner);
  return runner;
}

function lastBuilt(): StubbedRunner {
  const runner = built.at(-1);
  if (runner === undefined) throw new Error('no runner was built before its request');
  return runner;
}

function lastRequest(): TurnRequest {
  return lastBuilt().request(workFolder());
}

function permissionQuestions(): number {
  return lastBuilt().run.lines.filter((line) => line.includes(PERMISSION_ASKED)).length;
}

function argvOf(entries: Record<string, unknown>[]): string[] {
  return (entries.find((entry) => 'argv' in entry)?.argv ?? []) as string[];
}

function settingsOf(argv: readonly string[]): unknown {
  const flag = argv.indexOf('--settings');
  return JSON.parse(argv[flag + 1] ?? 'null');
}

describe('coding agent runner', { timeout: PROCESS_TEST_MS }, () => {
  agentRunnerContract(
    'CodingAgentRunner',
    {
      build: (script, situation) => {
        const { runner, box } = stubbed(stubMode(script));
        return { runner, check: new CodingAgentCheck(versionedClaude(box.folder, situation), EXPECTED_VERSION) };
      },
      verdicts: { ready: 'ok', outdated: 'refused', missing: 'refused' },
      ownRuleQuestions: permissionQuestions,
    },
    lastRequest,
  );

  it.each([
    ['first', 'session-7'],
    ['go-on', 'session-7'],
    ['fresh', SCRIPTED_SESSION],
  ] as const)('a turn that starts %s with a known session ends in the session %s', async (start: SessionStart, session) => {
    const { runner, request } = stubbed();

    const end = await runner.start(request(workFolder(), { start, session: 'session-7' }), new RecordingTurnHost(), new AbortController().signal);

    expect(end).toEqual({ kind: 'ended', session, text: 'done' });
  });

  it("a turn launches with the owner's author marks: no commit or pull request mark, no session link, no git instructions", async () => {
    const { runner, box, request } = stubbed();

    await runner.start(request(workFolder()), new RecordingTurnHost(), new AbortController().signal);

    expect(settingsOf(argvOf(box.entries()))).toMatchObject({
      attribution: { commit: '', pr: '', sessionUrl: false },
      includeGitInstructions: false,
    });
  });

  it('the question for a call the host asks about shows its input redacted', async () => {
    const { runner, request } = stubbed({ STUB_MODE: 'calls', STUB_TOOL: 'Bash', STUB_INPUT: JSON.stringify({ command: `echo ${SECRET}` }) });
    const host = new RecordingTurnHost({ verdict: ASK });

    await runner.start(request(workFolder()), host, new AbortController().signal);

    expect(host.asked.flat().map((question) => question.humanText)).toEqual(['Bash: echo [secret: ghp_]']);
  });

  it('a call the host defers goes to the launch, which asks the owner through the permission prompt', async () => {
    const { runner, run, request } = stubbed({ STUB_MODE: 'calls', STUB_TOOL: 'Bash', STUB_INPUT: JSON.stringify({ command: 'git tag zz-built' }) });
    const host = new RecordingTurnHost({ verdict: { kind: 'defer' } });

    await runner.start(request(workFolder()), host, new AbortController().signal);

    expect({ asked: host.asked.length, permission: run.lines.some((line) => line.startsWith('developer: permission asked: Bash: git tag zz-built')) }).toEqual({ asked: 0, permission: true });
  });
});
