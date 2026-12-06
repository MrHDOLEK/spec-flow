import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VAULT_KEY_NAME } from '../flow-contracts/actor-environment.ts';
import type { SecretSource } from './secret-source.ts';

export function keyFilePath(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'vault-key.env');
}

export type KeyReader = () => Promise<string>;

export function vaultKeyReader(source: SecretSource): KeyReader {
  return () => source.secret(VAULT_KEY_NAME);
}
