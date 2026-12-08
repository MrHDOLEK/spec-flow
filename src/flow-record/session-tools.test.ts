import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scratchFlow } from './scratch-flow.fixture.ts';
import { FOLDER_VAULT_SWITCHES } from '../adapters/notes-folder/folder-vault.fixture.ts';
import { sessionTools } from '../processes/spec-flow/api/index.ts';

describe('session tools', () => {
  it('the engine knowledge tools answer with the texts of the old session tools', async () => {
    const flow = scratchFlow();
    const pages = join(flow.vaultFolder, 'Knowledge', 'Tickets');
    mkdirSync(pages, { recursive: true });
    writeFileSync(join(pages, 'ZZ-5.md'), '---\nid: ZZ-5\n---\nthe needle is here\n');
    const tools = sessionTools({ flow: flow.ports, runHolds: async () => false, runStatus: async () => '' });
    const call = async (name: string, args: Record<string, unknown>) => tools.find((tool) => tool.name === name)?.call(args);

    const found = await call('knowledge', { words: 'needle' });
    const missing = await call('knowledge', { words: 'zzqq' });
    const topics = await call('knowledge_topics', {});
    writeFileSync(join(flow.vaultFolder, FOLDER_VAULT_SWITCHES.searchSilent), '');
    const silent = await call('knowledge', { words: 'needle' });

    expect([found, missing, topics, silent]).toEqual([
      'Knowledge/Tickets/ZZ-5.md',
      'no page for zzqq',
      'no topics: the vault listed none',
      'the vault did not answer',
    ]);
  });

  it('the knowledge tool lists the found pages without reading them', async () => {
    const flow = scratchFlow();
    const pages = join(flow.vaultFolder, 'Knowledge', 'Tickets');
    mkdirSync(pages, { recursive: true });
    writeFileSync(join(pages, 'ZZ-5.md'), '---\nid: ZZ-5\n---\nthe needle is here\n');
    writeFileSync(join(flow.vaultFolder, FOLDER_VAULT_SWITCHES.readError), '');
    const knowledge = sessionTools({ flow: flow.ports, runHolds: async () => false, runStatus: async () => '' }).find((tool) => tool.name === 'knowledge');

    const answer = await knowledge?.call({ words: 'needle' });

    expect(answer).toBe('Knowledge/Tickets/ZZ-5.md');
  });
});
