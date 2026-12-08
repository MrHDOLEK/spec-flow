import { homedir } from 'node:os';
import { loadConfiguration } from '../adapters/settings-files/index.ts';
import { runCollector, SpanMeter } from '../bridges/trace-export/index.ts';
import { configuredSecretSource, STUDIO_TOKEN_NAME, secretNames } from '../adapters/secret-store/index.ts';
import { repositoryPath } from './run-wiring.ts';
import { specRunMastra, studioServer } from './spec-run-mastra.ts';
import { observabilityFileBeside, prepareStateFolder, storeUrl } from './store-path.ts';
import { studioWiring } from './studio-wiring.ts';
import { collectedWorkflow, useRunWiring } from '../bridges/workflow-host/index.ts';
import { SPEC_TRACE_KEY } from '../processes/spec-flow/values/index.ts';

const env = process.env;
const home = env.HOME || homedir();
const cwd = repositoryPath(env);

prepareStateFolder(home);

const { configuration } = loadConfiguration({ home, cwd, env });
const secrets = configuredSecretSource({ env, home, kind: configuration.secrets.source });
const studioToken = await secrets.secret(STUDIO_TOKEN_NAME);
const meter = new SpanMeter(SPEC_TRACE_KEY);
const wired = studioWiring(env, cwd, meter.record);
wired.redactor.remember(STUDIO_TOKEN_NAME, studioToken);
const collector = await runCollector(configuration.telemetry, wired.redactor, secrets, collectedWorkflow);

export const mastra = specRunMastra(storeUrl(home), undefined, {
  observabilityFile: observabilityFileBeside(storeUrl(home)),
  server: studioServer(studioToken),
  secretNames: secretNames(configuration),
  redactor: wired.redactor,
  meter,
  ...(collector ? { collector } : {}),
});

useRunWiring(async () => wired);
