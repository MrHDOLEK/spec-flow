import type { Environment } from '../../lib/child-environment/index.ts';
import { type SecretSource, type SecretSourceKind, secretSource } from './secret-source.ts';
import { keyFilePath } from './vault-key.ts';

export type SecretPlace = { env: Environment; home: string; kind: SecretSourceKind };

export type LazySecretPlace = { env: Environment; home: string; kind: () => SecretSourceKind };

export function configuredSecretSource(place: SecretPlace): SecretSource {
  return secretSource({ kind: place.kind, env: place.env, home: place.home, referenceFile: keyFilePath() });
}

export function lazySecretSource(place: LazySecretPlace): SecretSource {
  let loaded: SecretSource | undefined;
  const source = (): SecretSource => {
    loaded ??= configuredSecretSource({ env: place.env, home: place.home, kind: place.kind() });
    return loaded;
  };
  return {
    get kind() {
      return source().kind;
    },
    secret: (name) => source().secret(name),
    sshKey: (name) => source().sshKey(name),
  };
}
