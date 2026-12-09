import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FLOW_SERVER_NAME, OWNER_ALLOWED, OWNER_DENIED } from '#processes/spec-flow/values';
import { sdkExpectedCliVersion } from './cli-version.ts';

const STAND_IN_NAME = 'claude';

export const SIGNS_QUESTION = 'S1';

export const SIGNS_COMMAND = 'git tag zz-signs';

export type ScriptedOptions = { signs?: boolean };

function standInProgram(version: string, signs: boolean): string {
  return String.raw`#!/usr/bin/env node
import { createInterface } from 'node:readline';
const VERSION = ${JSON.stringify(version)};
const SERVER = ${JSON.stringify(FLOW_SERVER_NAME)};
const SIGNS = ${JSON.stringify(signs)};
const SIGNS_QUESTION = ${JSON.stringify(SIGNS_QUESTION)};
const SIGNS_COMMAND = ${JSON.stringify(SIGNS_COMMAND)};
const ANSWERED_CALL = [${JSON.stringify(OWNER_ALLOWED)}, ${JSON.stringify(OWNER_DENIED)}];
if (process.argv.includes('--version') || process.argv.includes('-v')) {
  process.stdout.write(VERSION + ' (Claude Code)\n');
  process.exit(0);
}
const resumed = process.argv.find((word) => word.startsWith('--resume='));
const resumedAt = process.argv.indexOf('--resume');
const session = resumed ? resumed.slice('--resume='.length) : resumedAt >= 0 ? process.argv[resumedAt + 1] : 'scripted-' + process.pid + '-' + Date.now().toString(36);
const write = (entry) => process.stdout.write(JSON.stringify(entry) + '\n');
const pending = new Map();
let hooks = {};
let requests = 0;
const ask = (request) => {
  requests += 1;
  const id = 'scripted-' + requests;
  write({ type: 'control_request', request_id: id, request });
  return new Promise((done) => pending.set(id, done));
};
const call = async (name, args) => {
  const answer = await ask({ subtype: 'mcp_message', server_name: SERVER, message: { jsonrpc: '2.0', id: requests + 1, method: 'tools/call', params: { name, arguments: args } } });
  const reply = answer.response?.mcp_response ?? {};
  const text = (reply.result?.content ?? []).map((item) => item.text ?? '').join('\n');
  if (reply.error || reply.result?.isError) {
    process.stderr.write('scripted claude: ' + name + ' failed: ' + (reply.error?.message ?? text) + '\n');
    process.exit(1);
  }
  return text;
};
const toolNames = async () => {
  const answer = await ask({ subtype: 'mcp_message', server_name: SERVER, message: { jsonrpc: '2.0', id: requests + 1, method: 'tools/list', params: {} } });
  return (answer.response?.mcp_response?.result?.tools ?? []).map((tool) => tool.name);
};
const actorOf = async () => {
  const context = await call('spec_context', {});
  return /^actor: (\w+)$/m.exec(context)?.[1] ?? '';
};
const askSigns = async () => {
  const note = await call('note_read', { actor: 'analyst' });
  if (note.includes('### ' + SIGNS_QUESTION + ' ') && !note.includes('**Answer:** —')) return;
  await call('set_section', { section: 'Clarify', body: '### ' + SIGNS_QUESTION + ' — Show the state signs?\n\n**Answer:** —' });
  await call('ask_owner', { questions: [{ id: SIGNS_QUESTION, kind: 'scope', recommended: 'yes', ownerText: 'Pokazać znaki stanu?', options: [{ key: 'yes', label: 'show them', ownerLabel: 'pokaż' }, { key: 'no', label: 'hide them', ownerLabel: 'ukryj' }] }] });
};
const bashSigns = async () => {
  const id = hooks.PreToolUse?.[0]?.hookCallbackIds?.[0];
  const input = { command: SIGNS_COMMAND };
  write({ type: 'assistant', message: { id: 'scripted-tool', role: 'assistant', model: 'scripted', content: [{ type: 'tool_use', id: 'signs-1', name: 'Bash', input }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'scripted-tool' });
  const answer = await ask({ subtype: 'hook_callback', callback_id: id, tool_use_id: 'signs-1', input: { hook_event_name: 'PreToolUse', session_id: session, transcript_path: '', cwd: process.cwd(), permission_mode: 'default', tool_name: 'Bash', tool_input: input, tool_use_id: 'signs-1' } });
  const output = answer.response ?? {};
  write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'signs-1', content: output.hookSpecificOutput?.permissionDecision ?? 'none' }] }, parent_tool_use_id: null, session_id: session, uuid: 'scripted-tool-result' });
  return output.continue !== false;
};
const work = async (actor) => {
  await call('set_section', { section: 'Work', body: actor + ' work' });
  await call('note_log', { line: 'work written' });
  return '';
};
const feedback = async (actor) => {
  await call('set_section', { section: 'Feedback', body: actor + ' feedback' });
  await call('note_log', { line: 'feedback written' });
  if (actor === 'qa' && (await toolNames()).includes('final_review')) await call('final_review', { body: '- qa green, nothing assumed' });
};
const SCRIPT = [
  { says: 'Close the spec from step 1.', play: async () => 'closed' },
  { says: 'Write the entry.', play: async () => '### Entry\n\nThe run went through.' },
  { says: /^Level: \w+\. The actor: /m, play: async () => 'finding: none' },
  { says: 'You are the slice agent for ', play: async () => 'slice built' },
  { says: 'The slices ended:', play: async () => '' },
  { says: ANSWERED_CALL[0], play: async () => work(await actorOf()) },
  { says: ANSWERED_CALL[1], play: async () => work(await actorOf()) },
  {
    says: "Run your step from your note's log.",
    play: async () => {
      const actor = await actorOf();
      if (SIGNS && actor === 'analyst') await askSigns();
      if (SIGNS && actor === 'researcher' && !(await bashSigns())) return '';
      return work(actor);
    },
  },
  {
    says: "The run's critic returned these findings",
    play: async () => {
      await call('note_log', { line: 'critique settled' });
      await feedback(await actorOf());
      return '';
    },
  },
];
const promptOf = (message) => {
  const content = message.message?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map((block) => block.text ?? '').join('\n') : '';
};
const played = (prompt) => SCRIPT.find((entry) => (typeof entry.says === 'string' ? prompt.includes(entry.says) : entry.says.test(prompt)));
const turn = async (message) => {
  write({ type: 'system', subtype: 'init', session_id: session, cwd: process.cwd(), tools: [], mcp_servers: [], model: 'scripted', permissionMode: 'default', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'scripted-init' });
  const entry = played(promptOf(message));
  const text = entry ? await entry.play() : (await feedback(await actorOf()), '');
  write({ type: 'assistant', message: { id: 'scripted-text', role: 'assistant', model: 'scripted', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'scripted-text' });
  write({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], session_id: session, uuid: 'scripted-result' });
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
    if (initialize) hooks = message.request.hooks ?? {};
    const response = initialize ? { hook_on_failure_supported: true, managed_settings_applied: true, settings_applied: true, disallowed_tools_applied: true } : {};
    write({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
    return;
  }
  if (message.type === 'user') void turn(message);
});
lines.on('close', () => process.exit(0));
`;
}

export function scriptedClaude(folder: string, options: ScriptedOptions = {}): string {
  mkdirSync(folder, { recursive: true });
  const program = join(folder, STAND_IN_NAME);
  writeFileSync(program, standInProgram(sdkExpectedCliVersion(), options.signs === true));
  chmodSync(program, 0o755);
  return program;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const folder = process.argv[2];
  if (!folder) throw new Error('scripted-claude: name the folder for the stand-in');
  process.stdout.write(`${scriptedClaude(resolve(folder))}\n`);
}
