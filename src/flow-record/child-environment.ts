import { type Environment, VAULT_KEY_NAME } from '../flow-contracts/actor-environment.ts';

export function withoutVaultKey(env: Environment): Environment {
  const copy = { ...env };
  delete copy[VAULT_KEY_NAME];
  return copy;
}
