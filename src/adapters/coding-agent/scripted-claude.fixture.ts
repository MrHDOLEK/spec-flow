import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ACTORS, DESK_OPERATION_NAMES, FLOW_SERVER_NAME, OWNER_ALLOWED, OWNER_DENIED } from '#processes/spec-flow/values';
import { sdkExpectedCliVersion } from './cli-version.ts';

const STAND_IN_NAME = 'claude';

export const SIGNS_QUESTION = 'S1';

export const SIGNS_COMMAND = 'git tag zz-signs';

export const DESK_REPLY = 'the desk read your line';

export const DESK_SLOW_WORD = 'slowly';

export const DESK_SLOW_MS = 30_000;

export const LONG_AGENT_LINE =
  'The researcher reads the plans, the decision records and the code of the repository, and it writes down what is true now, word by word, for the owner.';

export const HELD_ACTOR = 'researcher';

export type DeskStandIn = { hold: string; log: string; realDesk?: string; holdBeforeStart?: boolean };

export type ScriptedOptions = { signs?: boolean; desk?: DeskStandIn; holdSeconds?: number };

const MS_PER_SECOND = 1000;

function standInProgram(version: string, signs: boolean, desk: DeskStandIn | undefined, holdMs: number): string {
  return String.raw`#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const VERSION = ${JSON.stringify(version)};
const SERVER = ${JSON.stringify(FLOW_SERVER_NAME)};
const SIGNS = ${JSON.stringify(signs)};
const HOLD_MS = ${JSON.stringify(holdMs)};
const SIGNS_QUESTION = ${JSON.stringify(SIGNS_QUESTION)};
const SIGNS_COMMAND = ${JSON.stringify(SIGNS_COMMAND)};
const DESK = ${JSON.stringify(desk ?? null)};
const DESK_OPERATIONS = ${JSON.stringify(DESK_OPERATION_NAMES)};
const DESK_REPLY = ${JSON.stringify(DESK_REPLY)};
const DESK_SLOW_WORD = ${JSON.stringify(DESK_SLOW_WORD)};
const DESK_SLOW_MS = ${JSON.stringify(DESK_SLOW_MS)};
const LONG_AGENT_LINE = ${JSON.stringify(LONG_AGENT_LINE)};
const HELD_ACTOR = ${JSON.stringify(HELD_ACTOR)};
const FORWARDED = new RegExp('^(' + ${JSON.stringify(ACTORS.join('|'))} + '|S[0-9]+): ', 'm');
const RUN_STEP = "Run your step from your note's log.";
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
const call = async (name, args, failureEnds = true) => {
  const answer = await ask({ subtype: 'mcp_message', server_name: SERVER, message: { jsonrpc: '2.0', id: requests + 1, method: 'tools/call', params: { name, arguments: args } } });
  const reply = answer.response?.mcp_response ?? {};
  const text = (reply.result?.content ?? []).map((item) => item.text ?? '').join('\n');
  if (reply.error || reply.result?.isError) {
    process.stderr.write('scripted claude: ' + name + ' failed: ' + (reply.error?.message ?? text) + '\n');
    if (failureEnds) process.exit(1);
  }
  return text;
};
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const deskOf = (systemPrompt) => {
  const text = JSON.stringify(systemPrompt ?? '');
  return DESK !== null && DESK_OPERATIONS.every((name) => text.includes('- ' + name + ': '));
};
const said = (text) => write({ type: 'assistant', message: { id: 'scripted-said', role: 'assistant', model: 'scripted', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'scripted-said' });
const waitHold = async () => {
  writeFileSync(DESK.hold + '.held', '');
  while (existsSync(DESK.hold)) await pause(100);
};
const held = async () => {
  said(LONG_AGENT_LINE);
  await waitHold();
};
const heldBeforeStart = async (prompt) => DESK !== null && DESK.holdBeforeStart === true && prompt.includes(RUN_STEP) && (await actorOf()) === HELD_ACTOR && (await waitHold());
const deskTurn = async (prompt) => {
  appendFileSync(DESK.log, JSON.stringify(prompt) + '\n');
  if (prompt.includes(DESK_SLOW_WORD)) await pause(DESK_SLOW_MS);
  const target = FORWARDED.exec(prompt)?.[1];
  if (target) await call('forward', { target }, false);
  else await call('reply', { text: DESK_REPLY }, false);
  return '';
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
    says: RUN_STEP,
    play: async () => {
      const actor = await actorOf();
      if (SIGNS && actor === 'analyst') await askSigns();
      if (SIGNS && actor === 'researcher' && !(await bashSigns())) return '';
      if (DESK !== null && actor === HELD_ACTOR) await held();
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
  if (!deskLaunch) await heldBeforeStart(promptOf(message));
  write({ type: 'system', subtype: 'init', session_id: session, cwd: process.cwd(), tools: [], mcp_servers: [], model: 'scripted', permissionMode: 'default', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'scripted-init' });
  const prompt = promptOf(message);
  if (HOLD_MS > 0 && !deskLaunch) await new Promise((done) => setTimeout(done, HOLD_MS));
  const entry = deskLaunch ? { play: () => deskTurn(prompt) } : played(prompt);
  const text = entry ? await entry.play() : (await feedback(await actorOf()), '');
  write({ type: 'assistant', message: { id: 'scripted-text', role: 'assistant', model: 'scripted', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'scripted-text' });
  write({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], session_id: session, uuid: 'scripted-result' });
};
let deskLaunch = false;
let realDesk;
const handedOff = (line) => {
  realDesk = spawn(DESK.realDesk, process.argv.slice(2), { stdio: ['pipe', 'inherit', 'inherit'] });
  realDesk.on('exit', (code) => process.exit(code ?? 1));
  realDesk.stdin.write(line + '\n');
};
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  if (realDesk) {
    realDesk.stdin.write(line + '\n');
    return;
  }
  const message = JSON.parse(line);
  if (message.type === 'control_response') {
    pending.get(message.response.request_id)?.(message.response);
    return;
  }
  if (message.type === 'control_request') {
    const initialize = message.request?.subtype === 'initialize';
    if (initialize) hooks = message.request.hooks ?? {};
    if (initialize) deskLaunch = deskOf(message.request.systemPrompt);
    if (deskLaunch && DESK.realDesk) {
      handedOff(line);
      return;
    }
    const response = initialize ? { hook_on_failure_supported: true, managed_settings_applied: true, settings_applied: true, disallowed_tools_applied: true } : {};
    write({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } });
    return;
  }
  if (message.type === 'user') void turn(message);
});
lines.on('close', () => (realDesk ? realDesk.stdin.end() : process.exit(0)));
`;
}

export function scriptedClaude(folder: string, options: ScriptedOptions = {}): string {
  mkdirSync(folder, { recursive: true });
  const program = join(folder, STAND_IN_NAME);
  writeFileSync(program, standInProgram(sdkExpectedCliVersion(), options.signs === true, options.desk, (options.holdSeconds ?? 0) * MS_PER_SECOND));
  chmodSync(program, 0o755);
  return program;
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const folder = process.argv[2];
  if (!folder) throw new Error('scripted-claude: name the folder for the stand-in');
  process.stdout.write(`${scriptedClaude(resolve(folder))}\n`);
}
