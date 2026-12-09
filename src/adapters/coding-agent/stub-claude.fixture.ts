import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sdkExpectedCliVersion } from './cli-version.ts';

const STUB = String.raw`#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
if (process.argv.includes('--version')) {
  process.stdout.write(${JSON.stringify(sdkExpectedCliVersion())} + ' (Claude Code)\n');
  process.exit(0);
}
const log = process.env.STUB_LOG;
const mode = process.env.STUB_MODE ?? 'plain';
const text = process.env.STUB_TEXT ?? 'done';
const note = (entry) => { if (log) appendFileSync(log, JSON.stringify(entry) + '\n'); };
const write = (entry) => process.stdout.write(JSON.stringify(entry) + '\n');
const resumed = process.argv.find((word) => word.startsWith('--resume='));
const session = resumed ? resumed.slice('--resume='.length) : 'stub-session-1';
note({ argv: process.argv.slice(2), pid: process.pid, key: 'SPEC_VAULT_KEY' in process.env, actor: process.env.SPEC_RUN_ACTOR ?? null, home: process.env.CLAUDE_CONFIG_DIR ?? null, cwd: process.cwd() });
const pending = new Map();
let asked = 0;
const ask = (request) => {
  asked += 1;
  const id = 'stub-' + asked;
  write({ type: 'control_request', request_id: id, request });
  return new Promise((resolve) => pending.set(id, resolve));
};
const replay = async () => {
  for (const line of readFileSync(process.env.STUB_REPLAY, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    const entry = JSON.parse(line);
    if (entry.type === 'control_response') continue;
    if (entry.type === 'control_request') note({ replayed: (await ask(entry.request)).response ?? null });
    else write(entry);
  }
};
const toolInput = JSON.parse(process.env.STUB_INPUT ?? '{}');
const call = async (tool, judgedTwice) => {
  write({ type: 'assistant', message: { id: 'm0', role: 'assistant', model: 'stub', content: [{ type: 'tool_use', id: 't1', name: tool, input: toolInput }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-call' });
  await ask({ subtype: 'hook_callback', callback_id: 'hook_0', tool_use_id: 't1', input: { hook_event_name: 'PreToolUse', session_id: session, transcript_path: '', cwd: process.cwd(), permission_mode: 'default', tool_name: tool, tool_input: toolInput, tool_use_id: 't1' } });
  if (judgedTwice) {
    const answer = await ask({ subtype: 'can_use_tool', tool_name: tool, input: toolInput, tool_use_id: 't1' });
    note({ permission: answer.response ?? answer });
  }
  write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'called' }], is_error: false }] }, parent_tool_use_id: null, session_id: session, uuid: 'u-called' });
};
const turn = async () => {
  if (mode === 'breaks') process.exit(1);
  if (mode === 'replay') return replay();
  write({ type: 'system', subtype: 'init', session_id: session, cwd: process.cwd(), tools: [], mcp_servers: mode === 'unlisted-server' ? [{ name: 'spec-run', status: 'connected' }, { name: 'stranger', status: 'connected' }] : [], model: 'stub', permissionMode: 'auto', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'u-init' });
  if (mode === 'permission') {
    write({ type: 'assistant', message: { id: 'm0', role: 'assistant', model: 'stub', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'git tag zz-built' } }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-tool' });
    const answer = await ask({ subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git tag zz-built' }, tool_use_id: 't1' });
    note({ permission: answer.response ?? answer });
  }
  if (mode === 'rate-limit') {
    write({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1796400000 }, uuid: 'u-rate', session_id: session });
    await new Promise(() => {});
  }
  if (mode === 'silent' || mode === 'unlisted-server') await new Promise(() => {});
  if (mode === 'calls' || mode === 'judged-twice') await call(process.env.STUB_TOOL, mode === 'judged-twice');
  write({ type: 'assistant', message: { id: 'm1', role: 'assistant', model: 'stub', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-text' });
  write({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0.0123, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], session_id: session, uuid: 'u-result' });
};
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    pending.get(message.response.request_id)?.(message.response);
    return;
  }
  if (message.type === 'control_request') {
    const initialize = message.request?.subtype === 'initialize';
    if (initialize) note({ sdkMcpServers: message.request.sdkMcpServers ?? null, skills: message.request.skills ?? null });
    const response = initialize ? { hook_on_failure_supported: true, managed_settings_applied: true, settings_applied: true, disallowed_tools_applied: true } : {};
    write({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
    return;
  }
  if (message.type === 'user') void turn();
});
lines.on('close', () => process.exit(0));
`;

const GROUP_STUB = `#!/bin/bash
echo "pid=$$ pgid=$(ps -o pgid= -p $$ | tr -d ' ')" >> "$STUB_LOG"
env | grep -E '^(SPEC_VAULT_KEY|SPEC_RUN_ACTOR|CLAUDE_CONFIG_DIR)=' | sed 's/^SPEC_VAULT_KEY=.*/SPEC_VAULT_KEY=present/' >> "$STUB_LOG"
sleep 60 &
echo "grandchild=$!" >> "$STUB_LOG"
wait
`;

export type StubBox = { folder: string; claude: string; log: string; entries(): Record<string, unknown>[]; text(): string };

export function stubBox(kind: 'protocol' | 'group'): StubBox {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-stub-'));
  const claude = join(folder, 'claude');
  const log = join(folder, 'stub.log');
  writeFileSync(log, '');
  writeFileSync(claude, kind === 'protocol' ? STUB : GROUP_STUB);
  chmodSync(claude, 0o755);
  return {
    folder,
    claude,
    log,
    text: () => readFileSync(log, 'utf8'),
    entries: () =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
