import { join } from 'node:path';
import type { Environment } from '../../lib/child-environment/index.ts';

const OBSIDIAN_DOCUMENTS = ['Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents'];
const VAULT_FOLDER_NAME = 'SPEC_VAULT_DIR';

export function obsidianVaultFolder(env: Environment, home: string, vault: string): string {
  return env[VAULT_FOLDER_NAME] || join(home, ...OBSIDIAN_DOCUMENTS, env.SPEC_VAULT || vault);
}
