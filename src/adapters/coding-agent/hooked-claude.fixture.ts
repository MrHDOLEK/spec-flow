import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type HookedMode = 'hooked' | 'miss' | 'task-open' | 'network' | 'streamed';

const HOOKED_STUB = String.raw`#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const log = process.env.STUB_LOG;
const mode = process.env.STUB_MODE ?? 'hooked';
const note = (entry) => { if (log) appendFileSync(log, JSON.stringify(entry) + '\n'); };
const write = (entry) => process.stdout.write(JSON.stringify(entry) + '\n');
const session = 'stub-session-hooked';
const pending = new Map();
let asked = 0;
let hooks = {};
const ask = (request) => {
  asked += 1;
  const id = 'stub-' + asked;
  write({ type: 'control_request', request_id: id, request });
  return new Promise((resolve) => pending.set(id, resolve));
};
note({ env: Object.keys(process.env).sort(), socket: process.env.SSH_AUTH_SOCK ?? null, argv: process.argv.slice(2) });
const call = process.env.STUB_CALL ? JSON.parse(process.env.STUB_CALL) : { command: 'ls' };
const turn = async () => {
  write({ type: 'system', subtype: 'init', session_id: session, cwd: process.cwd(), tools: [], mcp_servers: [], model: 'stub', permissionMode: 'default', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'u-init' });
  if (mode === 'task-open') {
    write({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep' }], session_id: session, uuid: 'u-task' });
    await new Promise(() => {});
  }
  if (mode === 'network') {
    for (const host of ['registry.npmjs.org', 'github.com']) {
      const answer = await ask({ subtype: 'can_use_tool', tool_name: 'SandboxNetworkAccess', input: { host }, tool_use_id: 'n-' + host });
      note({ network: host, answer: answer.response ?? answer });
    }
  }
  write({ type: 'assistant', message: { id: 'm0', role: 'assistant', model: 'stub', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: call }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-tool' });
  if (mode === 'hooked' || mode === 'network' || mode === 'streamed') {
    const id = hooks.PreToolUse?.[0]?.hookCallbackIds?.[0];
    const answer = await ask({ subtype: 'hook_callback', callback_id: id, tool_use_id: 't1', input: { hook_event_name: 'PreToolUse', session_id: session, transcript_path: '', cwd: process.cwd(), permission_mode: 'default', tool_name: 'Bash', tool_input: call, tool_use_id: 't1' } });
    note({ hook: answer.response ?? answer });
  }
  write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'file' }] }, parent_tool_use_id: null, session_id: session, uuid: 'u-result-t1' });
  if (mode === 'streamed') {
    const stream = (event) => write({ type: 'stream_event', event, parent_tool_use_id: null, session_id: session, uuid: 'u-stream' });
    stream({ type: 'message_start', message: { id: 'm1', model: 'stub', usage: { input_tokens: 999999, output_tokens: 1 } } });
    stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'do' } });
    stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ne' } });
    stream({ type: 'content_block_stop', index: 0 });
  }
  write({ type: 'assistant', message: { id: 'm1', role: 'assistant', model: 'stub', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-text' });
  write({ type: 'result', subtype: 'success', is_error: false, result: 'done', num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0.01, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], session_id: session, uuid: 'u-result' });
};
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    pending.get(message.response.request_id)?.(message.response);
    return;
  }
  if (message.type === 'control_request') {
    const request = message.request ?? {};
    let response = {};
    if (request.subtype === 'initialize') {
      hooks = request.hooks ?? {};
      note({ initialize: { keys: Object.keys(request), hooks: Object.keys(hooks), managedSettings: request.managedSettings ?? null, settings: request.settings ?? null, disallowedTools: request.disallowedTools ?? null, systemPrompt: request.systemPrompt ?? null } });
      response = { hook_on_failure_supported: true, managed_settings_applied: true, settings_applied: true, disallowed_tools_applied: true };
    }
    write({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
    return;
  }
  if (message.type === 'user') void turn();
});
lines.on('close', () => process.exit(0));
`;

export type HookedBox = { claude: string; log: string; entries(): Record<string, unknown>[] };

export function hookedBox(): HookedBox {
  const folder = mkdtempSync(join(tmpdir(), 'spec-run-hooked-'));
  const claude = join(folder, 'claude');
  const log = join(folder, 'stub.log');
  writeFileSync(log, '');
  writeFileSync(claude, HOOKED_STUB);
  chmodSync(claude, 0o755);
  return {
    claude,
    log,
    entries: () =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('{'))
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
