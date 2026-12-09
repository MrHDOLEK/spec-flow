import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MCPClient } from '@mastra/mcp';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { sessionOperations } from '../../processes/spec-flow/api/index.ts';
import { knowledgeOperations } from '../../core/process-engine/api/index.ts';
import { MemoryContextSource } from '../../core/process-engine/io/context-source.fixture.ts';
import { EXIT } from '../views/index.ts';
import { ScriptedTerminal } from '../../run-continuity/actor-script.fixture.ts';
import { STAND_IN_KEY, startPluginStandIn } from '../../adapters/notes-vault-plugin/plugin-stand-in.fixture.ts';
import type { ToolAct } from '../../run-continuity/tool-launch.fixture.ts';
import { type VaultScene, vaultScene } from '../../run-continuity/vault-scene.fixture.ts';
import { agentToolServer } from '../../bridges/agent-tool-server/index.ts';
import { INSIDE_A_RUN, sessionProcessCommands, sessionVaultCommands, specFlowOperations } from './agent-tool-server.root.ts';
import { processObjects } from './process-objects.ts';
import { VAULT_KEY_NAME } from '../../processes/spec-flow/values/index.ts';
import { configureFilePath, secretSource, keyFilePath, vaultKeyReader } from '../../adapters/secret-store/index.ts';
import { PROCESS_TEST_MS } from '../../process-test-timeout.fixture.ts';
import { installPath } from '../../lib/install-root/index.ts';
import { freshSnapshot } from '../../run-continuity/run-snapshots.fixture.ts';
import { DatabaseExecutionStores, preparedStateFolder } from '../../adapters/execution-store-database/index.ts';
import { SystemClock } from '../../lib/clock/index.ts';
import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { runStoreOf } from '../../processes/spec-flow/storage/index.ts';
import { runStatePlaces } from '../../processes/spec-flow/values/index.ts';

const CLI = installPath('src', 'cli.ts');
const TICKET = 'Tickets/ZZ-1-print-the-date';
const folders: string[] = [];
const scenes: VaultScene[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  for (const scene of scenes.splice(0)) scene.cleanUp();
});

type OpStub = { root: string; home: string; log: string; env: NodeJS.ProcessEnv };

function opStub(): OpStub {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'spec-run-mcp-')));
  folders.push(root);
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const log = join(root, 'op.log');
  mkdirSync(bin);
  mkdirSync(home);
  writeFileSync(join(bin, 'op'), `#!/bin/sh\necho "$@" >> '${log}'\necho '${STAND_IN_KEY}'\n`);
  chmodSync(join(bin, 'op'), 0o755);
  return { root, home, log, env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` } };
}

function opCalls(stub: OpStub): string[] {
  return existsSync(stub.log) ? readFileSync(stub.log, 'utf8').trim().split('\n') : [];
}

function scene(): VaultScene {
  const made = vaultScene();
  scenes.push(made);
  return made;
}

async function opened(s: VaultScene, ...flags: string[]): Promise<void> {
  await s.cli(['board', 'init']);
  expect((await s.cli(['new', 'ZZ-1', 'Print', 'the', 'date', ...flags])).code).toBe(EXIT.done);
}

async function served(s: VaultScene) {
  return agentToolServer(await specFlowOperations({ objects: processObjects(), env: s.env, places: runStatePlaces(s.home), cwd: s.repo, commands: s.commands }));
}

const clients = new WeakMap<object, Promise<Client>>();

function clientOf(server: ReturnType<typeof agentToolServer>): Promise<Client> {
  const known = clients.get(server);
  if (known) return known;
  const made = (async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'mcp-session-test', version: '0.1.0' });
    await client.connect(clientSide);
    return client;
  })();
  clients.set(server, made);
  return made;
}

async function call(server: ReturnType<typeof agentToolServer>, name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = await (await clientOf(server)).callTool({ name, arguments: args });
  return (result.content as Array<{ text?: string }>).map((part) => part.text ?? '').join('');
}

describe('mcp', { timeout: PROCESS_TEST_MS }, () => {
  it('mcp: lists the session operations', async () => {
    const stub = opStub();
    const names = [...sessionOperations, ...knowledgeOperations(new MemoryContextSource({}))].map((operation) => operation.name);
    const node = process.execPath;
    const current = new MCPClient({
      id: 'mcp-list-test',
      servers: { session: { command: node, args: [CLI, 'mcp'], env: stub.env as Record<string, string>, inheritDefaultEnv: false, cwd: stub.root } },
    });
    try {
      expect(Object.keys(await current.listTools())).toEqual(names.map((name) => `session_${name}`));
    } finally {
      await current.disconnect();
    }
    const earlier = new Client({ name: 'mcp-list-test-2025', version: '0.1.0' });
    await earlier.connect(new StdioClientTransport({ command: node, args: [CLI, 'mcp'], env: stub.env as Record<string, string>, cwd: stub.root }));
    try {
      expect((await earlier.listTools()).tools.map((tool) => tool.name)).toEqual(names);
    } finally {
      await earlier.close();
    }
    expect(opCalls(stub)).toEqual([]);
  });

  it('mcp: refuses inside a run', () => {
    const stub = opStub();
    const answer = spawnSync(process.execPath, [CLI, 'mcp'], {
      env: { ...stub.env, SPEC_RUN_ACTOR: 'ZZ-1' },
      cwd: stub.root,
      encoding: 'utf8',
      input: '',
      timeout: 30000,
    });
    expect(answer.status).toBe(EXIT.failed);
    expect(answer.stderr.trim()).toBe(INSIDE_A_RUN);
    expect(answer.stdout).toBe('');
    expect(opCalls(stub)).toEqual([]);
  });

  it('mcp: a spec ID that is not of the spec ID form is refused, never read as the start of another spec ID', async () => {
    const s = scene();
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    await record.openNote('analyst', 'hard', 'Analyst — why');
    const server = await served(s);
    const answer = await call(server, 'set_section', { spec: 'ZZ', actor: 'analyst', section: 'Work', body: 'Into the wrong spec.' });
    expect(answer).toContain('bad spec ID');
    expect(s.note(TICKET, 'analyst')).not.toContain('Into the wrong spec.');
  });

  it('mcp: reads the key at the first vault call only', async () => {
    const stub = opStub();
    const s = scene();
    await opened(s);
    const standIn = await startPluginStandIn(s.vault);
    try {
      const commands = await sessionVaultCommands(stub.env, vaultKeyReader(secretSource({ kind: '1password', env: stub.env, referenceFile: keyFilePath() })), standIn.url);
      const server = agentToolServer(await specFlowOperations({ objects: processObjects(), env: stub.env, places: runStatePlaces(stub.home), cwd: s.repo, commands }));
      expect(opCalls(stub)).toEqual([]);
      expect(await call(server, 'board_show', {})).toContain('## Backlog');
      expect(opCalls(stub)).toEqual(['read op://Homelab/obsidian-cli-rest-mcp/SPEC_VAULT_KEY']);
      expect(await call(server, 'note_read', { spec: 'ZZ-1', actor: 'analyst' })).toMatch(/^Error: .*not found/);
      standIn.refuse = 1;
      expect(await call(server, 'board_show', {})).toBe('');
      expect(await call(server, 'board_show', {})).toContain('## Backlog');
      expect(opCalls(stub)).toHaveLength(1);
      expect(standIn.calls.length).toBeGreaterThan(2);
    } finally {
      standIn.server.closeAllConnections();
      await new Promise((resolve) => standIn.server.close(resolve));
    }
  });

  it('mcp: under the file source the key comes from configure.env, and op is never called', async () => {
    const stub = opStub();
    const s = scene();
    await opened(s);
    mkdirSync(join(stub.home, '.config', 'spec-run'), { recursive: true });
    writeFileSync(join(stub.home, '.config', 'spec-run', 'config.yaml'), 'secrets:\n  source: file\n');
    writeFileSync(configureFilePath(stub.home), `${VAULT_KEY_NAME}=${STAND_IN_KEY}\n`, { mode: 0o600 });
    const standIn = await startPluginStandIn(s.vault);
    try {
      const commands = await sessionProcessCommands(stub.env, s.repo, standIn.url);
      const server = agentToolServer(await specFlowOperations({ objects: processObjects(), env: stub.env, places: runStatePlaces(stub.home), cwd: s.repo, commands }));
      expect(await call(server, 'board_show', {})).toContain('## Backlog');
      expect(opCalls(stub)).toEqual([]);
    } finally {
      standIn.server.closeAllConnections();
      await new Promise((resolve) => standIn.server.close(resolve));
    }
  });

  it('mcp: a write to a held spec lands with a session line', async () => {
    const s = scene();
    await opened(s);
    const server = await served(s);
    await s.cli(['new', 'ZZ-2', 'Another', 'spec']);
    const places = runStatePlaces(s.home);
    preparedStateFolder(places.folder);
    const stores = new DatabaseExecutionStores({ url: places.storeUrl, redactor: new SecretRedactor(), clock: new SystemClock() });
    await runStoreOf(stores).save({ ...freshSnapshot('ZZ-1', false), status: 'suspended', stop: 'clarify', actor: 'analyst' });
    stores.close();
    const record = await s.parts().record('ZZ-1');
    await record.openNote('analyst', 'hard', 'Analyst — why');

    expect(await call(server, 'set_section', { spec: 'ZZ-1', actor: 'analyst', section: 'Work', body: 'From a session.' })).toBe('ok');
    expect(await call(server, 'summary_section', { spec: 'ZZ-1', section: 'Why', body: 'Because.' })).toBe('ok');
    expect(await call(server, 'note_log', { spec: 'ZZ-1', actor: 'analyst', line: 'a session note' })).toBe('ok');
    const analyst = s.note(TICKET, 'analyst');
    expect(analyst).toContain('## Work\n\nFrom a session.\n');
    expect(analyst).toMatch(/— session wrote: set_section Work\n- [0-9-]+ [0-9:]+ — session wrote: summary_section Why\n- [0-9-]+ [0-9:]+ — a session note\n$/);
    expect(s.vaultText(`${TICKET}/summary.md`)).toContain('## Why\n\nBecause.\n');
    expect(await call(server, 'spec_status', { spec: 'ZZ-1' })).toMatch(/^ZZ-1: analyst\/todo\nZZ-1 suspended, actor analyst, stop clarify: /);

    const other = await s.parts().record('ZZ-2');
    await other.openNote('analyst', 'hard', 'Analyst — why');
    expect(await call(server, 'set_section', { spec: 'ZZ-2', actor: 'analyst', section: 'Work', body: 'No run holds it.' })).toBe('ok');
    expect(s.note('Tickets/ZZ-2-another-spec', 'analyst')).not.toContain('session wrote');
  });

  it('mcp: a session write stops the run with foreign-line', async () => {
    const s = scene();
    await opened(s);
    let asked = false;
    s.script = async (act: ToolAct) => {
      if (act.step.owner !== 'analyst' || act.step.step !== 'work') return undefined;
      if (!asked) {
        asked = true;
        await act.call('set_section', { section: 'Clarify', body: '### Q1 — Which format?\n\n**Answer:** —\n' });
        const reply = await act.call('ask_owner', {
          questions: [{ id: 'Q1', ownerText: 'Jaki format?', options: [{ key: 'A', label: 'ISO 8601', ownerLabel: 'ISO 8601' }, { key: 'B', label: 'local', ownerLabel: 'lokalny' }], recommended: 'A' }],
        });
        expect(reply).toBe('The owner is away. End your step.');
        return { kind: 'ended', sessionId: '', text: '' };
      }
      await act.call('note_log', { line: 'work written' });
      return { kind: 'ended', sessionId: '', text: '' };
    };
    const started = await s.cli(['start', 'ZZ-1']);
    expect(started.err[0]).toBe('ZZ-1: suspended at clarify: Q1');

    expect(await call(await served(s), 'set_section', { spec: 'ZZ-1', actor: 'analyst', section: 'Work', body: 'The owner adds this.' })).toBe('ok');

    const refused = await s.cli(['resume', 'ZZ-1'], { terminal: new ScriptedTerminal([{ key: 'A', words: 'ISO' }]) });
    expect(refused.code).toBe(EXIT.suspended);
    expect(refused.err[0]).toBe('ZZ-1: suspended at foreign-line: 1 line(s): analyst: session wrote: set_section Work');
    expect(refused.err[1]).toContain('spec-run resume ZZ-1 --accept-lines');

    const accepted = await s.cli(['resume', 'ZZ-1', '--accept-lines'], { terminal: new ScriptedTerminal([{ key: 'A', words: 'ISO' }]) });
    expect(accepted.err).toEqual([]);
    expect(accepted.code).toBe(EXIT.done);
    expect(s.note(TICKET, 'analyst')).toMatch(/— owner accepted lines: 1 in analyst\n/);
  });
});
