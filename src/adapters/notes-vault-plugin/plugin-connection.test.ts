import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { documentsContract } from '../../core/process-engine/io/documents.contract.ts';
import type { DocumentCommands } from '../../core/process-engine/io/index.ts';
import { guardedVault } from '../note-write-lock/index.ts';
import { pluginConnection } from './plugin-connection.ts';
import { STAND_IN_KEY, startPluginStandIn } from './plugin-stand-in.fixture.ts';

documentsContract('guardedVault on pluginConnection', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'notes-plugin-')));
  const opened = startPluginStandIn(root).then((standIn) => ({
    standIn,
    connection: pluginConnection({ url: standIn.url, key: async () => STAND_IN_KEY, vaultName: 'Manager' }),
  }));
  onTestFinished(async () => {
    const { standIn, connection } = await opened;
    await connection.close();
    standIn.server.closeAllConnections();
    await new Promise((resolve) => standIn.server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });
  const commands: DocumentCommands = { run: async (command, params) => (await opened).connection.run(command, params) };
  return guardedVault({ commands, readTries: 1, retryMs: 0 });
});
