import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@libsql/client';
import { afterEach, describe, expect, it } from 'vitest';
import { standInPlacesText, standInUserFile } from '#adapters/settings-files/machine-places.fixture.ts';
import { stubBox } from '#adapters/coding-agent/stub-claude.fixture.ts';
import { type StandInModel, standInModel } from '#adapters/model-agent/stand-in-model.fixture.ts';
import type { ProcessEntry } from '#engine/api';
import { type ExecutionStorage, type ExecutionStore, storeIn } from '#engine/storage';
import { SecretRedactor } from '#lib/secret-redaction';
import { FLOW_SERVER_NAME, runStatePlaces } from '#processes/spec-flow/api';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { processObjects } from './process-objects.ts';
import { runProcess } from './process-run.root.ts';
import { processTable } from './process-table.ts';
import { unisolatedSandbox } from '#adapters/model-agent/unisolated-sandbox.fixture.ts';
import { xdgFolders } from '#lib/xdg-folders';

type Note = { readonly key: string };

const NOTE_STORAGE: ExecutionStorage<Note> = {
  table: 'note_snapshots',
  codec: { encode: (note) => ({ id: note.key, key: note.key, status: 'success', pid: 1, data: JSON.stringify(note) }), decode: (data) => JSON.parse(data) as Note },
};

const TOPIC = 'lock-free queues';
const REPORT = '# Lock-free queues\n\nMichael and Scott, 1996, describe the first one.';
const STUB_NAMES = ['PATH', 'HOME', 'STUB_MODE', 'STUB_REPLAY', 'STUB_TEXT', 'STUB_LOG'];

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function scratchHome(): string {
  const folder = realpathSync(mkdtempSync(`${tmpdir()}/process-run-`));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function runPlace(env: NodeJS.ProcessEnv, print: (line: string) => void = () => undefined) {
  return { objects: processObjects(), redactor: new SecretRedactor(), env, print };
}

async function storedRows(home: string, query: string): Promise<readonly unknown[][]> {
  const client = createClient({ url: runStatePlaces(xdgFolders({}, home).state).storeUrl });
  try {
    const { rows } = await client.execute(query);
    return rows.map((row) => Object.values(row));
  } finally {
    client.close();
  }
}

function storedTables(home: string): Promise<readonly unknown[]> {
  return storedRows(home, "SELECT name FROM sqlite_master WHERE type = 'table'");
}

function served(id: number, name: string, args: Record<string, string>) {
  return { type: 'control_request', request: { subtype: 'mcp_message', server_name: FLOW_SERVER_NAME, message: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } } };
}

const REPLAY_SESSION = 'stub-research-session';

function hookedRead(folder: string, path: string) {
  const input = { hook_event_name: 'PreToolUse', session_id: REPLAY_SESSION, transcript_path: '', cwd: folder, permission_mode: 'default', tool_name: 'Read', tool_input: { file_path: path }, tool_use_id: 't-read' };
  return { type: 'control_request', request: { subtype: 'hook_callback', callback_id: 'hook_0', tool_use_id: 't-read', input } };
}

function hookedCall(folder: string, tool: string, toolInput: Record<string, unknown>, id: string) {
  const input = { hook_event_name: 'PreToolUse', session_id: REPLAY_SESSION, transcript_path: '', cwd: folder, permission_mode: 'default', tool_name: tool, tool_input: toolInput, tool_use_id: id };
  return { type: 'control_request', request: { subtype: 'hook_callback', callback_id: 'hook_0', tool_use_id: id, input } };
}

function researcherReplay(folder: string, calls: readonly unknown[] = []): string {
  const session = REPLAY_SESSION;
  const lines = [
    { type: 'system', subtype: 'init', session_id: session, cwd: folder, tools: [], mcp_servers: [], model: 'stub', permissionMode: 'default', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'u-init' },
    ...calls,
    served(1, 'write_report', { text: REPORT }),
    served(2, 'append_mark', { line: 'report written' }),
    { type: 'assistant', message: { id: 'm1', role: 'assistant', model: 'stub', content: [{ type: 'text', text: 'report written' }], usage: { input_tokens: 1, output_tokens: 1 } }, parent_tool_use_id: null, session_id: session, uuid: 'u-text' },
    { type: 'result', subtype: 'success', is_error: false, result: 'report written', num_turns: 1, duration_ms: 1, duration_api_ms: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 }, modelUsage: {}, permission_denials: [], session_id: session, uuid: 'u-result' },
  ];
  const file = join(folder, 'researcher.replay');
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join('\n'));
  return file;
}

function standInComputer(home: string, calls: (folder: string) => readonly unknown[] = () => [], userLayer = ''): NodeJS.ProcessEnv {
  const box = stubBox('protocol');
  cleanups.push(() => rmSync(box.folder, { recursive: true, force: true }));
  const claudeHome = join(home, 'claude-home');
  mkdirSync(claudeHome);
  mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), `environment:\n${STUB_NAMES.map((name) => `  - ${name}\n`).join('')}${userLayer}${standInPlacesText(home, join(home, 'notes'))}`);
  return { HOME: home, PATH: process.env.PATH, SPEC_RUN_CLAUDE_PATH: box.claude, SPEC_RUN_CLAUDE_HOME: claudeHome, STUB_MODE: 'replay', STUB_REPLAY: researcherReplay(box.folder, calls(box.folder)), STUB_LOG: box.log };
}

function stubEntries(env: NodeJS.ProcessEnv): Record<string, unknown>[] {
  return readFileSync(String(env.STUB_LOG), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function codingAgentHomes(env: NodeJS.ProcessEnv): readonly unknown[] {
  return stubEntries(env)
    .filter((entry) => 'argv' in entry)
    .map((entry) => entry.home);
}

function codingAgentOffers(env: NodeJS.ProcessEnv) {
  const entries = readFileSync(String(env.STUB_LOG), 'utf8')
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { argv?: string[]; sdkMcpServers?: string[] | null });
  return {
    servers: entries.filter((entry) => 'sdkMcpServers' in entry).map((entry) => entry.sdkMcpServers),
    browserWords: entries.flatMap((entry) => entry.argv ?? []).filter((word) => word.includes(BROWSER_TOOL_PREFIX)),
  };
}

function modelTool(tool: string): string {
  return `mcp__${FLOW_SERVER_NAME}__${tool}`;
}

type StreamedModel = { doStream(options: { tools?: readonly { name: string }[] }): Promise<unknown> };

function toolsOffered(standIn: StandInModel, offered: Set<string>): StandInModel['model'] {
  const model = standIn.model as unknown as StreamedModel;
  const watched: StreamedModel = {
    ...model,
    doStream: (options) => {
      for (const tool of options.tools ?? []) offered.add(tool.name);
      return model.doStream(options);
    },
  };
  return watched as unknown as StandInModel['model'];
}

const BROWSER_TOOL_PREFIX = 'mcp__browser__';
const BROWSER_GOTO = `${BROWSER_TOOL_PREFIX}browser_goto`;

describe('runProcess', () => {
  it('runProcess: returns the result of the entry of its table row and closes the stores it opened', async () => {
    const home = scratchHome();
    let kept: ExecutionStore<Note> | undefined;
    const entry: ProcessEntry = async (subject, parts) => {
      kept = storeIn(parts.stores, NOTE_STORAGE);
      await kept.save({ key: subject });
      return { status: 'success' };
    };

    const result = await runProcess('notes', TOPIC, runPlace({ HOME: home }), { notes: async () => entry });
    const closed = kept?.latest(TOPIC);

    expect(result).toEqual({ status: 'success' });
    await expect(closed).rejects.toThrow();
  });

  it('runProcess: the research row on a computer with no coding agent refuses with the runner check and writes no row', async () => {
    const home = scratchHome();
    standInUserFile(home);
    const missing = join(home, '.local', 'bin', 'claude');

    const result = await runProcess('research', TOPIC, runPlace({ HOME: home }), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({ result: { status: 'refused', message: expect.stringContaining(`claude at ${missing} did not start`) }, tables: [] });
  });

  it('runProcess: the research row refuses a topic that its subject form does not hold before it loads the configuration', async () => {
    const home = scratchHome();
    mkdirSync(join(home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(home, '.config', 'spec-run', 'config.yaml'), 'environment: [');

    const result = await runProcess('research', '../outside', runPlace({ HOME: home }), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({ result: { status: 'refused', message: expect.stringContaining('not a research topic: ../outside') }, tables: [] });
  });

  it('runProcess: the research row refuses before any turn and any row when the environment holds no key for the second model', async () => {
    const home = scratchHome();
    const env = standInComputer(home);

    const result = await runProcess('research', TOPIC, runPlace(env), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: { status: 'refused', message: 'refused: the model anthropic/claude-sonnet-5-5 of research.secondModel needs the key ANTHROPIC_API_KEY in the environment. Set ANTHROPIC_API_KEY and start the research again.' },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when a user layer names a second model whose key the environment lacks', async () => {
    const home = scratchHome();
    const env = { ...standInComputer(home, () => [], 'research:\n  secondModel:\n    model: openai/gpt-5\n'), ANTHROPIC_API_KEY: 'stand-in-key' };

    const result = await runProcess('research', TOPIC, runPlace(env), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: { status: 'refused', message: 'refused: the model openai/gpt-5 of research.secondModel needs the key OPENAI_API_KEY in the environment. Set OPENAI_API_KEY and start the research again.' },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when a research profile names an account that accounts does not list', async () => {
    const home = scratchHome();
    const env = standInComputer(home, () => [], 'research:\n  researcher:\n    account: work\n');
    const table = processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox, model: () => standInModel([[{ text: 'accepted' }]]).model });

    const result = await runProcess('research', TOPIC, runPlace(env), table);

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: { status: 'refused', message: 'refused: research.researcher: the profile names the account work, which accounts does not list. Add the account to accounts or name another one.' },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when a user layer puts the researcher on mastra-agent with no model', async () => {
    const home = scratchHome();
    const env = standInComputer(home, () => [], 'research:\n  researcher:\n    runner: mastra-agent\n');

    const result = await runProcess('research', TOPIC, runPlace(env), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: { status: 'refused', message: 'refused: research.researcher runs on mastra-agent and names no model. Set research.researcher.model and start the research again.' },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when the researcher on mastra-agent has no browser that starts', async () => {
    const home = scratchHome();
    const layer = 'research:\n  researcher:\n    runner: mastra-agent\n    model: anthropic/claude-sonnet-5-5\n';
    const env = { ...standInComputer(home, () => [], layer), ANTHROPIC_API_KEY: 'stand-in-key' };
    const table = processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox, browser: async () => 'Chrome executable not found' });

    const result = await runProcess('research', TOPIC, runPlace(env), table);

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: {
        status: 'refused',
        message: 'refused: research.researcher runs on mastra-agent and browses the web in Chromium, which did not start: Chrome executable not found. Run spec-run install and start the research again.',
      },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when a user layer names a second model with no provider part', async () => {
    const home = scratchHome();
    const env = standInComputer(home, () => [], 'research:\n  secondModel:\n    model: claude-sonnet\n');

    const result = await runProcess('research', TOPIC, runPlace(env), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: { status: 'refused', message: 'refused: the model claude-sonnet of research.secondModel names no provider that the model agent knows. Name the model as provider/model.' },
      tables: [],
    });
  });

  it('runProcess: the research row refuses before any turn and any row when a user layer puts the second model on claude-code and keeps its provider/model name', async () => {
    const home = scratchHome();
    const env = standInComputer(home, () => [], 'research:\n  secondModel:\n    runner: claude-code\n');

    const result = await runProcess('research', TOPIC, runPlace(env), processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox }));

    expect({ result, tables: await storedTables(home) }).toEqual({
      result: {
        status: 'refused',
        message:
          'refused: research.secondModel runs on claude-code, which takes no provider/model name, and names the model anthropic/claude-sonnet-5-5. Set research.secondModel.model to a Claude model name and start the research again.',
      },
      tables: [],
    });
  });

  it(
    'runProcess: the research row launches the second model with the account and the model that a user layer sets',
    async () => {
      const home = scratchHome();
      const env = standInComputer(home, () => [], `accounts:\n  work:\n    home: ${join(home, 'work-home')}\nresearch:\n  secondModel:\n    account: work\n    model: openai/gpt-5\n`);
      const secondModel = standInModel([[{ text: 'accepted' }]]);
      const launched: unknown[] = [];
      const table = processTable({
        tmpRoot: join(home, 'tmp'),
        localSandbox: unisolatedSandbox,
        model: (profile) => {
          launched.push({ name: profile.name, account: profile.account, model: profile.model });
          return secondModel.model;
        },
      });

      const result = await runProcess('research', TOPIC, runPlace(env), table);

      expect({ result, launched }).toEqual({ result: { status: 'success' }, launched: [{ name: 'second-model', account: 'work', model: 'openai/gpt-5' }] });
    },
    PROCESS_TEST_MS,
  );

  it(
    'runProcess: the research row launches the researcher on the coding agent in the home of the account that a user layer sets',
    async () => {
      const home = scratchHome();
      const workHome = join(home, 'work-home');
      const env = standInComputer(home, () => [], `accounts:\n  work:\n    home: ${workHome}\nresearch:\n  researcher:\n    account: work\n`);
      const table = processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox, model: () => standInModel([[{ text: 'accepted' }]]).model });

      const result = await runProcess('research', TOPIC, runPlace(env), table);

      expect({ result, homes: codingAgentHomes(env) }).toEqual({ result: { status: 'success' }, homes: [workHome] });
    },
    PROCESS_TEST_MS,
  );

  it(
    'runProcess: the research row runs the researcher on the model agent with the browser and the second model on the coding agent when a user layer swaps their runners',
    async () => {
      const home = scratchHome();
      const layer = 'research:\n  researcher:\n    runner: mastra-agent\n    model: anthropic/claude-sonnet-5-5\n  secondModel:\n    runner: claude-code\n    model: claude-sonnet-5-5\n';
      const env = { ...standInComputer(home, () => [], layer), STUB_MODE: 'plain', STUB_TEXT: 'accepted' };
      const researcher = standInModel([
        [
          { tool: modelTool('write_report'), input: { text: REPORT } },
          { tool: modelTool('append_mark'), input: { line: 'report written' } },
        ],
        [{ text: 'report written' }],
      ]);
      const launched: unknown[] = [];
      const offered = new Set<string>();
      let browserChecks = 0;
      const table = processTable({
        tmpRoot: join(home, 'tmp'),
        localSandbox: unisolatedSandbox,
        model: (profile) => {
          launched.push(profile.name);
          return toolsOffered(researcher, offered);
        },
        browser: async () => {
          browserChecks += 1;
          return undefined;
        },
      });

      const result = await runProcess('research', TOPIC, runPlace(env), table);

      const rows = await storedRows(home, 'SELECT data FROM research_snapshots');
      const reports = rows.map(([data]) => (JSON.parse(String(data)) as { report: string }).report);
      expect({ result, launched, browserChecks, browses: offered.has(BROWSER_GOTO), codingAgentLaunches: codingAgentHomes(env).length, reports }).toEqual({
        result: { status: 'success' },
        launched: ['researcher'],
        browserChecks: 1,
        browses: true,
        codingAgentLaunches: 1,
        reports: [REPORT],
      });
    },
    PROCESS_TEST_MS,
  );

  it(
    'runProcess: the research row leaves a Read outside its place to the rules of the launch, which ask the human and hold the row suspended when nobody answers',
    async () => {
      const home = scratchHome();
      const env = standInComputer(home, (folder) => [hookedRead(folder, '/etc/hosts')]);
      const printed: string[] = [];
      const table = processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox, model: () => standInModel([[{ text: 'accepted' }]]).model });

      const result = await runProcess('research', TOPIC, runPlace(env, (line) => printed.push(line)), table);

      const stored = await storedRows(home, 'SELECT spec_id, status FROM research_snapshots');
      expect({ result, stored, asked: printed.filter((line) => line.startsWith('researcher: ')) }).toEqual({
        result: { status: 'suspended', stop: 'permission-prompt', detail: 'Read: /etc/hosts (input 617090dbd72b, session stub-research-session)' },
        stored: [['research-lock-free-queues', 'suspended']],
        asked: [
          'researcher: permission asked: Read: /etc/hosts (input 617090dbd72b, session stub-research-session)',
          'researcher: permission-prompt: Read: /etc/hosts (input 617090dbd72b, session stub-research-session)',
        ],
      });
    },
    PROCESS_TEST_MS,
  );

  it(
    'runProcess: the research row makes its place with git while the run names another repository in GIT_DIR',
    async () => {
      const home = scratchHome();
      const foreign = join(home, 'foreign.git');
      const env = { ...standInComputer(home), GIT_DIR: foreign, GIT_WORK_TREE: home };
      const table = processTable({ tmpRoot: join(home, 'tmp'), localSandbox: unisolatedSandbox, model: () => standInModel([[{ text: 'accepted' }]]).model });

      const result = await runProcess('research', TOPIC, runPlace(env), table);

      expect({ result, foreign: existsSync(foreign) }).toEqual({ result: { status: 'success' }, foreign: false });
    },
    PROCESS_TEST_MS,
  );

  it(
    'runProcess: the research row runs the coding agent and the model agent over their stand-ins to the end and stores the served report in research_snapshots',
    async () => {
      const home = scratchHome();
      const env = standInComputer(home);
      const secondModel = standInModel([[{ text: 'accepted' }]]);
      let browserChecks = 0;
      const table = processTable({
        tmpRoot: join(home, 'tmp'),
        localSandbox: unisolatedSandbox,
        model: () => secondModel.model,
        browser: async () => {
          browserChecks += 1;
          return undefined;
        },
      });

      const result = await runProcess('research', TOPIC, runPlace(env), table);

      const rows = await storedRows(home, 'SELECT spec_id, status, data FROM research_snapshots');
      const stored = rows.map(([key, status, data]) => [key, status, (JSON.parse(String(data)) as { report: string }).report]);
      expect({ result, stored, browserChecks, codingAgentOffers: codingAgentOffers(env) }).toEqual({
        result: { status: 'success' },
        stored: [['research-lock-free-queues', 'success', REPORT]],
        browserChecks: 0,
        codingAgentOffers: { servers: [[FLOW_SERVER_NAME]], browserWords: [] },
      });
    },
    PROCESS_TEST_MS,
  );

  it(
    'research: host changes the kind only',
    async () => {
      const home = scratchHome();
      const calls = (folder: string) => [hookedCall(folder, 'Write', { file_path: join(folder, 'written.txt'), content: 'x' }, 't-write'), hookedCall(folder, 'Bash', { command: 'touch touched.txt' }, 't-bash')];
      const env = standInComputer(home, calls, 'sandbox:\n  kind: host\n');
      const printed: string[] = [];
      let localSandboxes = 0;
      const table = processTable({
        tmpRoot: join(home, 'tmp'),
        localSandbox: (places, sandboxEnv) => {
          localSandboxes += 1;
          return unisolatedSandbox(places, sandboxEnv);
        },
        model: () => standInModel([[{ text: 'accepted' }]]).model,
      });

      const result = await runProcess('research', TOPIC, runPlace(env, (line) => printed.push(line)), table);

      const logged = stubEntries(env);
      const sandboxSettings = logged.flatMap((entry) => (entry.argv as string[] | undefined) ?? []).filter((word) => word.includes('"sandbox"')).map((word) => (JSON.parse(word) as { sandbox: unknown }).sandbox);
      const hookAnswers = logged.flatMap((entry) => ('replayed' in entry ? [entry.replayed as { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } }] : [])).flatMap((answer) => (answer.hookSpecificOutput === undefined ? [] : [answer.hookSpecificOutput]));
      expect({ result, sandboxSettings, localSandboxes, hookAnswers, printed }).toEqual({
        result: { status: 'success' },
        sandboxSettings: [{ enabled: false }],
        localSandboxes: 0,
        hookAnswers: [expect.objectContaining({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('refuses a write call') }), expect.objectContaining({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('refuses a shell call') })],
        printed: ['researcher: sandbox: host (the machine setting sandbox.kind)', 'second-model: sandbox: host (the machine setting sandbox.kind)'],
      });
    },
    PROCESS_TEST_MS,
  );
});
