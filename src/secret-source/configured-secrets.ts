import { homedir } from 'node:os';
import type { Environment } from '../flow-contracts/actor-environment.ts';
import { loadConfiguration } from '../run-configuration/run-configuration.ts';
import { type SecretSource, secretSource } from './secret-source.ts';
import { keyFilePath } from './vault-key.ts';

export type SecretPlace = { env: Environment; home?: string | undefined; cwd: string };

function homeOf(place: SecretPlace): string {
  return place.home ?? (place.env.HOME || homedir());
}

export function configuredSecretSource(place: SecretPlace): SecretSource {
  const home = homeOf(place);
  const { configuration } = loadConfiguration({ home, cwd: place.cwd, env: place.env });
  return secretSource({ kind: configuration.secrets.source, env: place.env, home, referenceFile: keyFilePath() });
}

export function lazySecretSource(place: SecretPlace): SecretSource {
  let loaded: SecretSource | undefined;
  const source = (): SecretSource => {
    loaded ??= configuredSecretSource(place);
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
