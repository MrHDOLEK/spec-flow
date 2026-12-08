import { VAULT_KEY_NAME } from '../../core/process-engine/values/index.ts';
import type { SecretSource } from './secret-source.ts';
import { installPath } from '../../lib/install-root/index.ts';

export function keyFilePath(): string {
  return installPath('vault-key.env');
}

export type KeyReader = () => Promise<string>;

export function vaultKeyReader(source: SecretSource): KeyReader {
  return () => source.secret(VAULT_KEY_NAME);
}
