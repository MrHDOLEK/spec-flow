import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { standInMachineText } from '#adapters/settings-files/machine-places.fixture.ts';
import { EXIT } from '../cli.ts';
import { specFlowPorts, NO_VAULT_KEY, notesFrom, processVaultCommands, vaultFlowParts } from '#command-line/start-up';
import { lockedNote } from '#processes/spec-flow/io';
import { ACTORS, notePath } from '#processes/spec-flow/values';
import type { DocumentsBackendKind } from '#engine/values';
import { notesIndexFile } from '#adapters/notes-search-index';
import { sessionVaultCommands } from '#command-line/start-up';
import { type VaultScene, vaultScene } from './vault-scene.fixture.ts';
import { loadConfiguration } from '#adapters/settings-files';
import { STAND_IN_KEY, type PluginStandIn, startPluginStandIn } from '#adapters/notes-vault-plugin/plugin-stand-in.fixture.ts';
import { PROCESS_TEST_MS } from '../process-test-timeout.fixture.ts';
import { installPath } from '#lib/install-root';

const CLI = installPath('src', 'cli.ts');
const TICKET = 'Tickets/ZZ-1-print-the-date';
const scenes: VaultScene[] = [];
const standIns: PluginStandIn[] = [];

afterEach(async () => {
  for (const standIn of standIns.splice(0)) {
    standIn.server.closeAllConnections();
    await new Promise((resolve) => standIn.server.close(resolve));
  }
  for (const made of scenes.splice(0)) made.cleanUp();
});

function folderConfigured(s: VaultScene): void {
  mkdirSync(join(s.home, '.config', 'spec-run'), { recursive: true });
  writeFileSync(join(s.home, '.config', 'spec-run', 'config.yaml'), `notes:\n  backend: folder\n  folder: ${s.vault}\n${standInMachineText(s.home)}`);
}

function configurationOf(s: VaultScene, cwd: string) {
  return () => loadConfiguration({ home: s.home, cwd, env: s.env }).configuration;
}

async function sceneOn(kind: DocumentsBackendKind): Promise<VaultScene> {
  const s = vaultScene();
  scenes.push(s);
  let pluginUrl: string | undefined;
  if (kind === 'obsidian') {
    const standIn = await startPluginStandIn(s.vault);
    standIns.push(standIn);
    pluginUrl = standIn.url;
  }
  const { backend } = await notesFrom({ backend: kind, vault: 'Manager', folder: s.vault }, 'en', {
    home: s.home,
    cwd: s.repo,
    env: s.env,
    key: async () => STAND_IN_KEY,
    ...(pluginUrl ? { pluginUrl } : {}),
  });
  expect(backend.kind).toBe(kind);
  s.parts = (cwd = s.repo) => vaultFlowParts({ commands: backend, cwd, env: s.env, retryMs: 0, lockWaitMs: 20, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });
  return s;
}

async function opened(s: VaultScene): Promise<void> {
  expect((await s.cli(['board', 'init'])).out).toEqual(['board scaffolded in vault Manager']);
  expect((await s.cli(['new', '--no-start', 'ZZ-1', 'Print', 'the', 'date'])).code).toBe(EXIT.done);
}

async function mcpClient(s: VaultScene): Promise<Client> {
  const client = new Client({ name: 'notes-backends-test', version: '0.1.0' });
  const env = { ...s.env, PATH: '/usr/bin:/bin' } as Record<string, string>;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, 'mcp'], env, cwd: s.repo }));
  return client;
}

function replyText(result: Awaited<ReturnType<Client['callTool']>>): string {
  return ((result.content ?? []) as Array<{ text?: string }>).map((item) => item.text ?? '').join('\n');
}

describe('notes backends', { timeout: PROCESS_TEST_MS }, () => {
  for (const kind of ['obsidian', 'folder'] as const) {
    it(`run: a spec runs from the analyst to the post-mortem on the ${kind} backend`, async () => {
      const s = await sceneOn(kind);
      await opened(s);
      const started = await s.cli(['start', 'ZZ-1']);
      expect(started.err).toEqual([]);
      expect(started).toMatchObject({ code: EXIT.done, out: ['ZZ-1: the run ended, the spec is closed'] });
      expect(s.launches.map((step) => `${step.owner}:${step.step}`).at(-1)).toBe('postmortem:postmortem');
      for (const actor of ACTORS) expect(readFileSync(join(s.vault, notePath(TICKET, actor)), 'utf8')).toMatch(/— feedback written\n/);
      expect(readFileSync(join(s.vault, notePath(TICKET, 'developer')), 'utf8')).toContain('## Work\n\ndeveloper work\n');
      expect(existsSync(join(s.vault, `${TICKET} 1`))).toBe(false);
    });
  }

  it('run: the run and spec-run mcp take the backend from the configuration', async () => {
    const s = vaultScene();
    scenes.push(s);
    expect(processVaultCommands({ env: s.env, cwd: s.repo, key: async () => '', configuration: configurationOf(s, s.repo) }).kind).toBe('obsidian');
    await expect(processVaultCommands({ env: s.env, cwd: s.repo, key: async () => '', configuration: configurationOf(s, s.repo) }).run('read', { path: 'Boards/Pipeline.md' })).rejects.toThrow(NO_VAULT_KEY);
    expect((await sessionVaultCommands(s.env, async () => STAND_IN_KEY, undefined, s.repo)).kind).toBe('obsidian');
    folderConfigured(s);
    const backend = processVaultCommands({ env: s.env, cwd: s.repo, key: async () => '', configuration: configurationOf(s, s.repo) });
    expect(backend.kind).toBe('folder');
    expect(await backend.run('create', { path: 'Boards/Pipeline.md', content: '## Backlog' })).toBe('Created: Boards/Pipeline.md');
    expect((await sessionVaultCommands(s.env, async () => '', undefined, s.repo)).kind).toBe('folder');
    expect(await backend.run('search', { query: 'Backlog', path: 'Boards' })).toBe('Boards/Pipeline.md');
    expect(existsSync(notesIndexFile(join(s.home, '.local', 'state', 'spec-run')))).toBe(true);
  });

  it('folder vault: a notes.folder that ends in a slash serves every command', async () => {
    const s = vaultScene();
    scenes.push(s);
    const places = { home: s.home, cwd: s.repo, env: s.env, key: async () => '' };
    for (const folder of [`${s.vault}/`, `${s.vault}/./`]) {
      const { backend, folder: resolved, index } = await notesFrom({ backend: 'folder', vault: 'Manager', folder }, 'en', places);
      expect(resolved).toBe(s.vault);
      expect(await backend.run('create', { path: 'Boards/Slash.md', content: '## Backlog', overwrite: true })).toBe('Created: Boards/Slash.md');
      expect(await backend.run('read', { path: 'Boards/Slash.md' })).toBe('## Backlog\n');
      expect(await backend.run('search', { query: 'Backlog', path: 'Boards' })).toContain('Boards/Slash.md');
      index?.close();
    }
  });

  it('folder vault: the run and the folder backend lock a note under one vault name', async () => {
    const s = vaultScene();
    scenes.push(s);
    const env = { ...s.env, SPEC_VAULT: '' };
    const notes = { backend: 'folder', vault: 'Elsewhere', folder: s.vault } as const;
    const { backend, index } = await notesFrom(notes, 'en', {
      home: s.home,
      cwd: s.repo,
      env,
      key: async () => '',
    });
    const ports = await specFlowPorts({ commands: backend, cwd: s.repo, env, notes: () => notes });
    const order: string[] = [];
    await Promise.all([
      lockedNote(ports, 'Boards/Held.md', async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        order.push('held');
      }),
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        await backend.run('create', { path: 'Boards/Held.md', content: 'x' });
        order.push('written');
      })(),
    ]);
    expect(order).toEqual(['held', 'written']);
    index?.close();
  });

  it('mcp: spec-run mcp serves the folder backend from the configuration with no key', async () => {
    const s = vaultScene();
    scenes.push(s);
    folderConfigured(s);
    s.parts = (cwd = s.repo) => vaultFlowParts({ commands: processVaultCommands({ env: s.env, cwd, key: async () => '', configuration: configurationOf(s, cwd) }), cwd, env: s.env, retryMs: 0, lockWaitMs: 20, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });
    await opened(s);
    const client = await mcpClient(s);
    try {
      expect(replyText(await client.callTool({ name: 'board_show', arguments: {} }))).toContain('## Backlog');
      const note = replyText(await client.callTool({ name: 'note_read', arguments: { spec: 'ZZ-1', actor: 'analyst' } }));
      expect(note).toBe(`Error: File "${notePath(TICKET, 'analyst')}" not found.`);
    } finally {
      await client.close();
    }
  });

  it('run: two writers on one note keep every line on the obsidian backend', async () => {
    const s = await sceneOn('obsidian');
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    const other = await s.parts().record('ZZ-1');
    await record.openNote('developer', 'balanced', 'Developer');
    const count = 30;
    await Promise.all([
      (async () => {
        for (let n = 1; n <= count; n += 1) await record.sectionLine('developer', 'Work', `run line ${n}`);
      })(),
      (async () => {
        for (let n = 1; n <= count; n += 1) await other.noteLog('developer', `other line ${n}`);
      })(),
    ]);
    const note = readFileSync(join(s.vault, notePath(TICKET, 'developer')), 'utf8');
    for (const writer of ['run', 'other']) {
      const numbers = note.split('\n').filter((line) => line.includes(`— ${writer} line `)).map((line) => Number(line.split(' ').at(-1)));
      expect(numbers).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    }
  }, 60000);

  it('folder vault: the run and spec-run mcp on one note keep every line', async () => {
    const s = vaultScene();
    scenes.push(s);
    folderConfigured(s);
    s.parts = (cwd = s.repo) => vaultFlowParts({ commands: processVaultCommands({ env: s.env, cwd, key: async () => '', configuration: configurationOf(s, cwd) }), cwd, env: s.env, retryMs: 0, lockWaitMs: 20, notes: () => ({ backend: 'obsidian', vault: 'Manager' }) });
    await opened(s);
    const record = await s.parts().record('ZZ-1');
    await record.openNote('developer', 'balanced', 'Developer');
    const client = await mcpClient(s);
    const count = 100;
    try {
      const fromRun = (async () => {
        for (let n = 1; n <= count; n += 1) await record.sectionLine('developer', 'Work', `run line ${n}`);
      })();
      const fromMcp = (async () => {
        for (let n = 1; n <= count; n += 1) {
          const reply = replyText(await client.callTool({ name: 'note_log', arguments: { spec: 'ZZ-1', actor: 'developer', line: `mcp line ${n}` } }));
          expect(reply).toBe('ok');
        }
      })();
      await Promise.all([fromRun, fromMcp]);
    } finally {
      await client.close();
    }
    const note = readFileSync(join(s.vault, notePath(TICKET, 'developer')), 'utf8');
    for (const writer of ['run', 'mcp']) {
      const numbers = note.split('\n').filter((line) => line.includes(`— ${writer} line `)).map((line) => Number(line.split(' ').at(-1)));
      expect(numbers).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    }
  }, 120000);
});
