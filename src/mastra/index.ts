import { homedir } from 'node:os';
import { loadConfiguration } from '../adapters/settings-files/index.ts';
import { SpanMeter } from '../run-telemetry/span-meter.ts';
import { configuredSecretSource, STUDIO_TOKEN_NAME, secretNames } from '../adapters/secret-store/index.ts';
import { runCollector } from './run-collector.ts';
import { repositoryPath } from './run-wiring.ts';
import { observabilityFileBeside, specRunMastra, studioServer } from './spec-run-mastra.ts';
import { prepareStateFolder, storeUrl } from './store-path.ts';
import { studioWiring } from './studio-wiring.ts';
import { useRunWiring } from './workflows/spec-run.ts';

const env = process.env;
const home = env.HOME || homedir();
const cwd = repositoryPath(env);

prepareStateFolder(home);

const { configuration } = loadConfiguration({ home, cwd, env });
const secrets = configuredSecretSource({ env, home, cwd });
const studioToken = await secrets.secret(STUDIO_TOKEN_NAME);
const meter = new SpanMeter();
const wired = studioWiring(env, cwd, meter.record);
wired.redactor.remember(STUDIO_TOKEN_NAME, studioToken);
const collector = await runCollector(configuration.telemetry, wired.redactor, secrets);

export const mastra = specRunMastra(storeUrl(home), undefined, {
  observabilityFile: observabilityFileBeside(storeUrl(home)),
  server: studioServer(studioToken),
  secretNames: secretNames(configuration),
  redactor: wired.redactor,
  meter,
  ...(collector ? { collector } : {}),
});

useRunWiring(async () => wired);
