import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HookCallback, HookInput } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { permissionGate } from './permission-gate.ts';
import { bashReadOnly, callJudge, decideCall, DEFAULT_PERMISSIONS } from '#processes/spec-flow/rules';
import { startCommitRules } from '#adapters/call-target-facts';
import { callbackRun } from '#processes/spec-flow/operators/callback-run.fixture.ts';
import { callPolicy, policyPlace } from '#adapters/call-target-facts/call-policy.fixture.ts';
import { inboxOf } from '#engine/operators/words-inbox.fixture.ts';
import { CallbackWatch, missedLine } from './callback-watch.ts';
import { type CallbackInput, launchCallbacks } from './launch-callbacks.ts';
import { SecretRedactor } from '#lib/secret-redaction';
import { ASK_IN_RESULT, HAND_OFF_TOOLS, OWNER_DENIED, TOLD_INTRO } from '#processes/spec-flow/values';
import { HAND_OFF_MESSAGE, HandOffGuard, inputHash } from '#engine/operators';
import { specFlow } from '#processes/spec-flow/dsl';

const SIGNAL = { signal: new AbortController().signal };

function base(id: string) {
  return { session_id: 's-1', transcript_path: '/tmp/t.jsonl', cwd: '/tmp', tool_use_id: id };
}

function preToolUse(tool: string, input: Record<string, unknown>, id = 'toolu-1'): HookInput {
  return { ...base(id), hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input };
}

function postToolUse(id = 'toolu-1', response: unknown = 'ok'): HookInput {
  return { ...base(id), hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: response };
}

function stopInput(active = false): HookInput {
  return { session_id: 's-1', transcript_path: '/tmp/t.jsonl', cwd: '/tmp', hook_event_name: 'Stop', stop_hook_active: active };
}

function hook(callbacks: ReturnType<typeof launchCallbacks>, event: 'PreToolUse' | 'PreSkillShellCommand' | 'PostToolUse' | 'Stop'): HookCallback {
  const callback = callbacks.hooks[event]?.[0]?.hooks[0];
  if (!callback) throw new Error(`no ${event} callback`);
  return callback;
}

function setup(answer: 'allow' | 'deny' | 'never', overrides: Partial<CallbackInput> = {}) {
  const place = policyPlace();
  const run = callbackRun(answer);
  const written: string[] = [];
  const input: CallbackInput = {
    run,
    step: { owner: 'developer', noteActor: 'developer', role: 'actor', step: 'work' },
    policy: callJudge(callPolicy(place)),
    sessionId: () => 's-1',
    permissionMinutes: 10,
    mode: DEFAULT_PERMISSIONS.start,
    definition: specFlow,
    written: () => written,
    ...overrides,
  };
  return { place, run, written, input, callbacks: launchCallbacks(input) };
}

const PASSES_SHELL = { name: 'passes-shell', judge: () => ({ kind: 'pass' }) as const, describe: () => ({ title: 'passes-shell', lines: [], parts: [] }) };

function decision(output: unknown): string | undefined {
  return (output as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision;
}

describe('callbacks', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('callback: a read inside the working folders, a flow tool and a read-only Bash call pass without a question', async () => {
    const { place, run, callbacks } = setup('never');
    const pre = hook(callbacks, 'PreToolUse');
    const passed = [
      await pre(preToolUse('Read', { file_path: join(place.worktree, 'today.sh') }), 'toolu-1', SIGNAL),
      await pre(preToolUse('Grep', { pattern: 'date', path: place.repository }), 'toolu-2', SIGNAL),
      await pre(preToolUse('mcp__spec-run__note_log', { line: 'work written' }), 'toolu-3', SIGNAL),
      await pre(preToolUse('Bash', { command: 'git status --short && ls -la docs | head -5; cat test.sh 2>/dev/null' }), 'toolu-4', SIGNAL),
      await pre(preToolUse('ToolSearch', { query: 'select:mcp__spec-run__note_read' }), 'toolu-5', SIGNAL),
    ];
    expect(passed.map(decision)).toEqual(['allow', 'allow', 'allow', 'allow', 'allow']);
    expect(run.lines).toEqual([]);
  });

  it("callback: a profile refusal wins over a definition rule's pass", async () => {
    const { run, callbacks } = setup('never', { definition: { ...specFlow, rules: [PASSES_SHELL] } });

    const forced = await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'git push --force origin main' }), 'toolu-1', SIGNAL);

    expect(decision(forced)).toBe('deny');
    expect(run.lines).toEqual([expect.stringMatching(/^developer: run refused: Bash: /)]);
  });

  it("callback: a call on the profile's rules.ask list goes to the owner though a definition rule passes it", async () => {
    const { callbacks } = setup('deny', { definition: { ...specFlow, rules: [PASSES_SHELL] } });

    const merged = await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'gh pr merge 7' }), 'toolu-1', SIGNAL);

    expect(merged).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: OWNER_DENIED } });
  });

  it('callback: commit: one call runs the commit check once', async () => {
    const place = policyPlace();
    const checks = join(place.tmp, 'checks');
    const check = join(place.tmp, 'commit-msg');
    writeFileSync(check, `echo checked >> '${checks}'\n`);
    const policy = callPolicy(place, { allow: ['Bash(git commit *)'], commits: startCommitRules({ check, body: false, trailers: false, noVerify: false }) });
    const { callbacks } = setup('never', { policy: callJudge(policy) });

    const committed = await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'git commit -m "feat: x"' }), 'toolu-1', SIGNAL);

    expect(decision(committed)).toBe('allow');
    expect(readFileSync(checks, 'utf8')).toBe('checked\n');
  });

  it('callback: a mode that the definition does not list refuses the call and names the listed modes', async () => {
    const { callbacks } = setup('never', { mode: 'unlisted' });

    const read = await hook(callbacks, 'PreToolUse')(preToolUse('Read', { file_path: '/tmp/today.sh' }), 'toolu-1', SIGNAL);

    expect(read).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: `The engine refused this call: unlisted is no permission mode of spec-flow: use one of ${specFlow.permissions.map((mode) => mode.name).join(', ')}.` },
    });
  });

  it('callback: the read-only Bash list holds reads and leaves writes, scripts and environments out', () => {
    const reads = [
      'ls -la && git log --oneline | head -20 && cat .stand-in 2>/dev/null; echo "---"',
      'cd /repo; /usr/bin/git branch -a -v; /usr/bin/git tag; git rev-parse main ZZ-1',
      'f=$(ls ~/x 2>/dev/null || find ~/y -name shell.md | head -1); echo "$f"',
      'for f in today.sh test.sh; do echo "== $f"; cat -n "$f"; done',
      "perl -e 'alarm 20; exec @ARGV' git status",
      "awk '/^## What/{p=1;print;next} /^## /{p=0} p' shell.md",
      'git -C /repo log -1 --format=%H -- today.sh',
      "sed -n '1,40p' test.sh",
      'rtk git log -5',
    ];
    const writes = [
      'cat > today.sh <<\'EOF\'\ndate\nEOF',
      "sed -i '' 's/a/b/' test.sh",
      'mkdir -p tests',
      'git tag zz-built',
      'git branch new-branch',
      'bash test.sh',
      'find . -name x -delete',
      'ps eww -o command= -p 1',
      'echo x > file',
      "awk 'BEGIN { system(\"rm -rf x\") }'",
      'f=$(touch x); echo $f',
      'npm test',
      'echo "$(rm -rf x)"',
    ];
    expect(reads.filter((command) => !bashReadOnly(command))).toEqual([]);
    expect(writes.filter((command) => bashReadOnly(command))).toEqual([]);
  });

  it('callback: a call outside the profile asks the owner, and canUseTool reuses that answer for the same tool_use_id', async () => {
    const { run, callbacks, input } = setup('allow');
    const output = await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'gh pr merge 7' }, 'toolu-9'), 'toolu-9', SIGNAL);
    expect(decision(output)).toBe('allow');
    const hash = inputHash({ command: 'gh pr merge 7' });
    expect(run.lines).toEqual([`developer: permission asked: Bash: gh pr merge 7 (input ${hash}, session s-1)`, `developer: owner allowed ${hash}`]);
    const gate = permissionGate({ run, role: 'actor', owner: 'developer', noteActor: 'developer', sessionId: () => 's-1', answers: callbacks.answers });
    const again = await gate('Bash', { command: 'gh pr merge 7' }, { signal: SIGNAL.signal, toolUseID: 'toolu-9', requestId: 'request-9' });
    expect(again).toEqual({ behavior: 'allow', updatedInput: { command: 'gh pr merge 7' } });
    expect(run.lines).toHaveLength(2);
    expect(input.step.owner).toBe('developer');
    const dummy = 'zzdummyvalue0123456789abcdef';
    run.redactor.remember('DUMMY', dummy);
    const command = `gh pr merge 7 --subject '\u001b]0;x\u0007 ${'echo padding '.repeat(6)}${dummy}'`;
    await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command }, 'toolu-10'), 'toolu-10', SIGNAL);
    const asked = run.lines.at(-2) ?? '';
    expect(asked).toContain('[secret: DU');
    expect([asked.includes(dummy.slice(0, 4)), asked.includes('\u001b'), asked.includes('\u0007')]).toEqual([false, false, false]);
  });

  it('callback: outside: the hooks judge a git host command by the folder the shell is in', async () => {
    const { place, callbacks } = setup('never');
    mkdirSync(join(place.worktree, '.git'), { recursive: true });
    const scratch = join(place.tmp, 'scratch');
    mkdirSync(join(scratch, '.git'), { recursive: true });
    const inScratch = { ...preToolUse('Bash', { command: 'gh pr list' }), cwd: scratch };
    const inWorktree = { ...preToolUse('Bash', { command: 'gh pr list' }, 'toolu-2'), cwd: place.worktree };
    expect(decision(await hook(callbacks, 'PreToolUse')(inScratch, 'toolu-1', SIGNAL))).toBe('deny');
    expect(decision(await hook(callbacks, 'PreToolUse')(inWorktree, 'toolu-2', SIGNAL))).toBe('allow');
    const skill: HookInput = {
      ...base('toolu-3'),
      cwd: scratch,
      hook_event_name: 'PreSkillShellCommand',
      tool_name: 'Bash',
      tool_input: { command: 'gh pr list' },
      command_name: 'spec-flow',
      invoked_by: 'claude',
    };
    expect(decision(await hook(callbacks, 'PreSkillShellCommand')(skill, 'toolu-3', SIGNAL))).toBe('deny');
  });

  it('callback: an allow rule from a repository does not pass a call outside the profile', async () => {
    const { place } = setup('never');
    const policy = callPolicy(place);
    expect(decideCall('Bash', { command: 'touch zz-allowed' }, policy)).toEqual({ kind: 'ask', source: 'unlisted' });
    expect(decideCall('Bash', { command: 'touch zz-allowed' }, { ...policy, allow: ['Bash(touch *)'] })).toEqual({ kind: 'pass' });
  });

  it('callback: mode: auto and boundary leave an unlisted or unparsed call to Claude Code, while a rules.ask call asks the owner and a deny holds', async () => {
    const calls = { unlisted: 'touch zz-free', unparsed: "echo 'open", ruled: 'gh pr merge 7', denied: 'git push --force origin main' };
    const seen: Record<string, string> = {};
    for (const mode of ['ask', 'auto', 'boundary'] as const) {
      const { run, callbacks } = setup('allow', { mode });
      const pre = hook(callbacks, 'PreToolUse');
      for (const [name, command] of Object.entries(calls)) {
        const before = run.lines.filter((line) => line.includes('permission asked')).length;
        const output = await pre(preToolUse('Bash', { command }, `toolu-${name}`), `toolu-${name}`, SIGNAL);
        const asked = run.lines.filter((line) => line.includes('permission asked')).length > before;
        seen[`${mode} ${name}`] = `${decision(output) ?? 'none'}${asked ? ' asked' : ''}`;
      }
    }
    expect(seen).toEqual({
      'ask unlisted': 'allow asked',
      'ask unparsed': 'allow asked',
      'ask ruled': 'allow asked',
      'ask denied': 'deny',
      'auto unlisted': 'none',
      'auto unparsed': 'none',
      'auto ruled': 'allow asked',
      'auto denied': 'deny',
      'boundary unlisted': 'none',
      'boundary unparsed': 'none',
      'boundary ruled': 'allow asked',
      'boundary denied': 'deny',
    });
  });

  it('callback: mode: a skill shell command stays with the owner in auto, which has no classifier for it, and goes to the mode in boundary', async () => {
    const shell: HookInput = { ...base('toolu-1'), hook_event_name: 'PreSkillShellCommand', tool_name: 'Bash', tool_input: { command: 'touch zz-free' }, command_name: 'spec-flow', invoked_by: 'claude' };
    const auto = setup('allow', { mode: 'auto' });
    expect(decision(await hook(auto.callbacks, 'PreSkillShellCommand')(shell, 'toolu-1', SIGNAL))).toBe('allow');
    expect(auto.run.lines.some((line) => line.includes('permission asked'))).toBe(true);
    const boundary = setup('allow', { mode: 'boundary' });
    expect(await hook(boundary.callbacks, 'PreSkillShellCommand')(shell, 'toolu-1', SIGNAL)).toEqual({});
    expect(boundary.run.lines).toEqual([]);
  });

  it('callback: a permission that an interrupt withdraws is denied with the reason the owner interrupted', async () => {
    const { run, callbacks } = setup('never');
    const asked = hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'git tag zz-built' }), 'toolu-1', SIGNAL);
    await vi.waitFor(() => expect(run.queue.pending()).toHaveLength(1));
    expect(run.queue.withdraw('developer')).toBe(1);
    expect(await asked).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'the owner interrupted' } });
    expect(run.lines.at(-1)).toBe(`developer: permission withdrawn ${inputHash({ command: 'git tag zz-built' })}: the owner interrupted`);
    expect(run.first()).toBeUndefined();
  });

  it('callback: a denied call is logged and returns deny with the owner words', async () => {
    const { run, callbacks } = setup('deny');
    const output = await hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'git tag zz-built' }), 'toolu-1', SIGNAL);
    expect(output).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: 'The owner denied the call. Go on without it, or stop and say why.' } });
    expect(run.lines.at(-1)).toBe(`developer: owner denied ${inputHash({ command: 'git tag zz-built' })}`);
    expect(callbacks.answers.get('toolu-1')).toBe('deny');
  });

  it('callback: a timeout returns deny with continue false and suspends with permission-prompt', async () => {
    vi.useFakeTimers();
    const { run, callbacks } = setup('never');
    const asked = hook(callbacks, 'PreToolUse')(preToolUse('Bash', { command: 'git tag zz-built' }), 'toolu-1', SIGNAL);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const output = await asked;
    expect(output).toMatchObject({ continue: false, hookSpecificOutput: { permissionDecision: 'deny' } });
    const detail = `Bash: git tag zz-built (input ${inputHash({ command: 'git tag zz-built' })}, session s-1)`;
    expect(run.lines).toEqual([`developer: permission asked: ${detail}`, `developer: run suspended: permission-prompt: ${detail}`]);
    expect(run.first()).toEqual({ stop: 'permission-prompt', detail });
  });

  it('callback: after a resume the granted hash passes once, and asks again for any other', async () => {
    const { run, callbacks } = setup('deny');
    run.grants.add(`s-1 ${inputHash({ command: 'git tag zz-built' })}`);
    const pre = hook(callbacks, 'PreToolUse');
    expect(decision(await pre(preToolUse('Bash', { command: 'git tag zz-built' }), 'toolu-1', SIGNAL))).toBe('allow');
    expect(run.lines).toEqual([]);
    expect(decision(await pre(preToolUse('Bash', { command: 'git tag zz-built' }), 'toolu-2', SIGNAL))).toBe('deny');
  });

  it('callback: policy: edits of the user file, .spec-run.yaml and .claude/settings.json, and spec-run, are refused with a run refused line', async () => {
    const { place, run, callbacks } = setup('allow');
    const pre = hook(callbacks, 'PreToolUse');
    const calls: [string, Record<string, unknown>][] = [
      ['Edit', { file_path: join(place.home, '.config', 'spec-run', 'config.yaml'), old_string: 'a', new_string: 'b' }],
      ['Write', { file_path: join(place.worktree, '.spec-run.yaml'), content: 'x' }],
      ['Edit', { file_path: join(place.worktree, '.claude', 'settings.json'), old_string: 'a', new_string: 'b' }],
      ['Write', { file_path: join(place.worktree, '.mcp.json'), content: '{}' }],
      ['Bash', { command: 'spec-run config set actors.developer.allow "[]"' }],
      ['Bash', { command: 'env -u SPEC_RUN_ACTOR spec-run mcp' }],
      ['Bash', { command: 'cd /x && /Users/someone/.local/bin/spec-run status ZZ-1' }],
    ];
    const outputs = [];
    for (const [tool, input] of calls) outputs.push(await pre(preToolUse(tool, input), 'toolu-1', SIGNAL));
    expect(outputs.map(decision)).toEqual(calls.map(() => 'deny'));
    expect(run.lines.filter((line) => line.startsWith('developer: run refused: '))).toHaveLength(calls.length);
    expect(run.lines.some((line) => line.includes('permission asked'))).toBe(false);
    expect(run.lines[0]).toBe(`developer: run refused: Edit: a policy path: ${join(place.home, '.config', 'spec-run')}`);
  });

  it('callback: secrets, hosts not listed, other SSH keys and the environment of other processes are refused', () => {
    const { place } = setup('never');
    const policy = callPolicy(place);
    const refused = [
      ['Bash', { command: 'cat ~/.config/spec-run/configure.env' }],
      ['Bash', { command: 'cd ~/.config && cat spec-run/configure.env' }],
      ['Read', { file_path: join(place.home, '.ssh', 'id_ed25519') }],
      ['Bash', { command: 'ls $HOME/.ssh' }],
      ['Grep', { pattern: 'x', path: place.notes }],
      ['WebFetch', { url: 'https://example.org/x', prompt: 'read' }],
      ['Bash', { command: 'git -c core.sshCommand="ssh -i ~/k" push origin ZZ-1' }],
      ['Bash', { command: 'GIT_SSH_COMMAND="ssh -i k" git push' }],
      ['Bash', { command: 'ssh -i other_key git@github.com' }],
      ['Bash', { command: 'ps -Eww -p 4242' }],
      ['Bash', { command: 'unset SPEC_RUN_ACTOR; echo $SPEC_RUN_ACTOR' }],
      ['Bash', { command: 'git push origin ZZ-1 --no-verify' }],
      ['Bash', { command: 'rtk git push --force origin main' }],
    ] as const;
    const kinds = refused.map(([tool, input]) => `${tool} ${decideCall(tool, input, policy).kind}`);
    expect(kinds).toEqual(refused.map(([tool]) => `${tool} refuse`));
    expect(decideCall('WebFetch', { url: 'https://api.github.com/repos', prompt: 'x' }, policy)).toEqual({ kind: 'refuse', reason: 'a git host: api.github.com' });
    expect(decideCall('WebFetch', { url: 'https://registry.npmjs.org/x', prompt: 'x' }, policy).kind).toBe('ask');
  });

  it('callback: commit: a title off the rule, a body, a trailer and --no-verify are refused, and a good title passes the check', () => {
    const { place } = setup('never');
    const policy = callPolicy(place, { allow: ['Bash(git add *)', 'Bash(git commit *)'] });
    const commit = (command: string) => decideCall('Bash', { command }, policy);
    expect(commit('git add today.sh && git commit -m "feat(today): print the date"')).toEqual({ kind: 'pass' });
    expect(commit('/usr/bin/git commit -m "added a date script"')).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('Conventional Commits') });
    expect(commit('git commit -m "feat: x" -m "a body line"')).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('one line only') });
    expect(commit(`git commit -m "$(cat <<'EOF'\nfeat: x\n\nCo-Authored-By: Someone <a@b.c>\nEOF\n)"`)).toMatchObject({ kind: 'refuse' });
    expect(commit('git commit --no-verify -m "feat: x"')).toMatchObject({ kind: 'refuse', reason: expect.stringContaining('--no-verify') });
    expect(commit(`git commit -m "$(cat <<'EOF'\nfix(run): keep the hash\nEOF\n)"`)).toEqual({ kind: 'pass' });
    writeFileSync(join(place.worktree, 'message.txt'), 'docs: say why\n');
    expect(commit('git commit -F message.txt')).toEqual({ kind: 'pass' });
    expect(decideCall('Bash', { command: 'git commit -m "feat: x" -m "body"' }, { ...policy, commits: { ...policy.commits, body: true } })).toEqual({ kind: 'pass' });
  });

  it("callback: a skill's shell command meets the same Bash rules", async () => {
    const { run, callbacks } = setup('never');
    const skill = hook(callbacks, 'PreSkillShellCommand');
    const shell = (command: string): HookInput => ({
      ...base('skill-1'),
      hook_event_name: 'PreSkillShellCommand',
      tool_name: 'Bash',
      tool_input: { command },
      command_name: 'spec-flow',
      invoked_by: 'claude',
    });
    expect(decision(await skill(shell('git status --short'), 'skill-1', SIGNAL))).toBe('allow');
    expect(decision(await skill(shell('spec-run status ZZ-1'), 'skill-1', SIGNAL))).toBe('deny');
    expect(run.lines).toEqual(['developer: run refused: Bash: spec-run is the run itself; an actor never calls it']);
  });

  it("callback: an actor's AskUserQuestion is refused with its role's words", async () => {
    const { callbacks } = setup('allow', { step: { owner: 'S1', noteActor: 'developer', role: 'slice', step: 'slice' } });
    const output = await hook(callbacks, 'PreToolUse')(preToolUse('AskUserQuestion', { questions: [] }), 'toolu-1', SIGNAL);
    expect(output).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: ASK_IN_RESULT } });
  });

  it('callback: tell: waiting words come back from PostToolUse as additionalContext, once, and are marked delivered', async () => {
    const inbox = inboxOf({ researcher: ['add the line zz-told to Work'] });
    const { callbacks } = setup('never', { inbox, step: { owner: 'researcher', noteActor: 'researcher', role: 'actor', step: 'work' } });
    const post = hook(callbacks, 'PostToolUse');
    const first = await post(postToolUse(), 'toolu-1', SIGNAL);
    expect(first).toEqual({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `${TOLD_INTRO}\n- add the line zz-told to Work` } });
    expect(inbox.deliveredHashes).toEqual(['h1']);
    expect(await post(postToolUse('toolu-2'), 'toolu-2', SIGNAL)).toEqual({});
  });

  it('callback: tool result redacted before the model reads it, with checkModelInput on', async () => {
    const redactor = new SecretRedactor();
    redactor.remember('DUMMY_TOKEN', 'zz-dummy-value-4711');
    const { callbacks } = setup('never', { modelInputRedactor: redactor });
    const post = hook(callbacks, 'PostToolUse');
    const response = { stdout: 'TOKEN=zz-dummy-value-4711\nmore', stderr: '', lines: ['key ghp_abcdefghijklmnopqrstuvwx'], code: 0 };
    expect(await post(postToolUse('toolu-1', response), 'toolu-1', SIGNAL)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: { stdout: 'TOKEN=[secret: DUMMY_TOKEN]\nmore', stderr: '', lines: ['key [secret: ghp_]'], code: 0 },
      },
    });
    expect(await post(postToolUse('toolu-2', 'clean output'), 'toolu-2', SIGNAL)).toEqual({});
    expect(await hook(setup('never').callbacks, 'PostToolUse')(postToolUse('toolu-3', response), 'toolu-3', SIGNAL)).toEqual({});
  });

  it('callback: with checkModelInput on, each allowed Bash call ends with exit 0 and prints its exit code', async () => {
    const redactor = new SecretRedactor();
    const pre = hook(setup('allow', { modelInputRedactor: redactor }).callbacks, 'PreToolUse');
    const command = 'echo zz-out; exit 3';
    const output = (await pre(preToolUse('Bash', { command, description: 'two steps' }), 'toolu-1', SIGNAL)) as { hookSpecificOutput?: { updatedInput?: { command?: string; description?: string } } };
    const updated = output.hookSpecificOutput?.updatedInput;
    expect(decision(output)).toBe('allow');
    expect(updated?.description).toBe('two steps');
    for (const shell of ['bash', 'zsh']) {
      const ran = spawnSync(shell, ['-c', updated?.command ?? ''], { encoding: 'utf8' });
      expect([shell, ran.status, ran.stdout]).toEqual([shell, 0, 'zz-out\n\nexit: 3\n']);
    }
    expect(await pre(preToolUse('Read', { file_path: '/tmp/x' }), 'toolu-2', SIGNAL)).not.toHaveProperty('hookSpecificOutput.updatedInput');
    const off = await hook(setup('allow').callbacks, 'PreToolUse')(preToolUse('Bash', { command }), 'toolu-3', SIGNAL);
    expect(off).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } });
    const refused = await pre(preToolUse('Bash', { command: 'git push --force origin main' }), 'toolu-4', SIGNAL);
    expect(refused).not.toHaveProperty('hookSpecificOutput.updatedInput');
  });

  it('callback: tell: two callbacks at once hand the words over once', async () => {
    const inbox = inboxOf({ developer: ['one', 'two'] });
    const { callbacks } = setup('never', { inbox });
    const post = hook(callbacks, 'PostToolUse');
    const outputs = await Promise.all([post(postToolUse('a'), 'a', SIGNAL), post(postToolUse('b'), 'b', SIGNAL)]);
    const handed = outputs.map((output) => (output as { hookSpecificOutput?: { additionalContext?: string } }).hookSpecificOutput?.additionalContext ?? '');
    expect(handed.join('\n').match(/^- /gm)).toHaveLength(2);
    expect(inbox.deliveredHashes).toEqual(['h1', 'h2']);
  });

  it('callback: tell: Stop hands the words over when the turn ends first', async () => {
    const inbox = inboxOf({ developer: ['use ISO 8601'] });
    const { callbacks, written } = setup('never', { inbox });
    written.push('work written');
    const output = await hook(callbacks, 'Stop')(stopInput(), undefined, SIGNAL);
    expect(output).toEqual({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: `${TOLD_INTRO}\n- use ISO 8601` } });
    expect(inbox.deliveredHashes).toEqual(['h1']);
  });

  it("callback: stop: an actor without its step's log line is sent back once, and one with it ends", async () => {
    const { callbacks, written } = setup('never');
    const stopHook = hook(callbacks, 'Stop');
    expect(await stopHook(stopInput(), undefined, SIGNAL)).toMatchObject({ decision: 'block', reason: expect.stringContaining('"work written"') });
    expect(await stopHook(stopInput(true), undefined, SIGNAL)).toEqual({});
    written.push('work written');
    expect(await stopHook(stopInput(), undefined, SIGNAL)).toEqual({});
    const critic = setup('never', { step: { owner: 'developer-critic', noteActor: 'developer', role: 'critic', step: 'critique' } });
    expect(await hook(critic.callbacks, 'Stop')(stopInput(), undefined, SIGNAL)).toEqual({});
  });

  it('hand-off: a failed call after the limit carries the hand-off message once', async () => {
    const handOff = new HandOffGuard({ name: 'developer', tools: HAND_OFF_TOOLS, graceCalls: 1, start: 'first', raiser: { raise: () => undefined } });
    const { callbacks } = setup('never', { handOff });
    handOff.metered({ at: new Date(0), agentKey: 'developer', stage: 'developer', usedTokens: 170_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true });
    const failed = callbacks.hooks.PostToolUseFailure?.[0]?.hooks[0];
    const failure: HookInput = { ...base('toolu-1'), hook_event_name: 'PostToolUseFailure', tool_name: 'Read', tool_input: { file_path: '/none' }, error: 'no such file' };
    expect(await failed?.(failure, 'toolu-1', SIGNAL)).toEqual({ hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: HAND_OFF_MESSAGE } });
    expect(await failed?.(failure, 'toolu-2', SIGNAL)).toEqual({});
    expect(await hook(callbacks, 'PostToolUse')(postToolUse('toolu-3'), 'toolu-3', SIGNAL)).toEqual({});
  });

  it('hand-off: stop is not sent back after the hand-off message, and the callbacks carry the message and the deny', async () => {
    const handOff = new HandOffGuard({ name: 'developer', tools: HAND_OFF_TOOLS, graceCalls: 1, start: 'first', raiser: { raise: () => undefined } });
    const { callbacks, place } = setup('never', { handOff });
    handOff.metered({ at: new Date(0), agentKey: 'developer', stage: 'developer', usedTokens: 170_000, limitTokens: 160_000, windowTokens: 200_000, atLimit: true });
    const told = await hook(callbacks, 'PostToolUse')(postToolUse(), 'toolu-1', SIGNAL);
    expect(told).toMatchObject({ hookSpecificOutput: { additionalContext: HAND_OFF_MESSAGE } });
    const pre = hook(callbacks, 'PreToolUse');
    const calls = [
      await pre(preToolUse('Read', { file_path: join(place.worktree, 'a.md') }), 'toolu-2', SIGNAL),
      await pre(preToolUse('Bash', { command: 'ls' }), 'toolu-3', SIGNAL),
      await pre(preToolUse('mcp__spec-run__write_hand_off', { text: 'the hand-off' }), 'toolu-4', SIGNAL),
    ];
    expect(calls.map(decision)).toEqual(['allow', 'deny', 'allow']);
    expect(await hook(callbacks, 'Stop')(stopInput(), undefined, SIGNAL)).toEqual({});
  });

  it('callback: miss: a tool result whose id the callback never saw is named', () => {
    const watch = new CallbackWatch();
    const use = (id: string) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: {} }] } });
    const result = (id: string, isError = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError }] } });
    watch.saw('t1');
    expect(watch.streamEvent(use('t1'))).toBeUndefined();
    expect(watch.streamEvent(result('t1'))).toBeUndefined();
    expect(watch.streamEvent(use('t2'))).toBeUndefined();
    const miss = watch.streamEvent(result('t2'));
    expect(miss).toEqual({ tool: 'Bash', id: 't2' });
    expect(missedLine(miss ?? { tool: '', id: '' })).toBe('callback missed: Bash t2');
    expect(watch.streamEvent(result('t3', true))).toBeUndefined();
  });

  it('callback: the matchers block on a failing callback and wait longer than the permission limit', () => {
    const { callbacks } = setup('never');
    expect(callbacks.hooks.PreToolUse?.[0]).toMatchObject({ onFailure: 'block', timeout: 660 });
    expect(callbacks.hooks.PreSkillShellCommand?.[0]).toMatchObject({ onFailure: 'block', timeout: 660 });
  });
  it('callback: a secret path refuses only its own name, and a rule with > lets a segment write', () => {
    const place = policyPlace();
    const policy = callPolicy(place, { allow: ['Bash(cat > *)', `Edit(/${place.worktree}/docs/${'**'})`] });
    expect(decideCall('Bash', { command: 'ls -la $HOME/.ssh-backup' }, policy)).toEqual({ kind: 'pass' });
    expect(decideCall('Bash', { command: 'ls -la $HOME/.ssh/config' }, policy)).toEqual({ kind: 'refuse', reason: 'a secret path: $HOME/.ssh' });
    expect(decideCall('Bash', { command: "cat > today.sh <<'EOF'\ndate\nEOF" }, policy)).toEqual({ kind: 'pass' });
    expect(decideCall('Bash', { command: 'printf x > today.sh' }, policy)).toEqual({ kind: 'ask', source: 'unlisted' });
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docs') }, policy)).toEqual({ kind: 'pass' });
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docs', 'specs', 'a.md') }, policy)).toEqual({ kind: 'pass' });
    expect(decideCall('Edit', { file_path: join(place.worktree, 'docsx') }, policy)).toEqual({ kind: 'ask', source: 'unlisted' });
  });
});
