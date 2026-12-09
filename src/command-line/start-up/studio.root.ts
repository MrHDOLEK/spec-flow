import { repositoryPath } from './process-wiring.root.ts';
import type { ClaimObjects } from './run-claims.ts';
import { observabilityFileBeside } from '../../core/process-engine/api/index.ts';
import { runStatePlaces } from '../../processes/spec-flow/api/index.ts';
import { studioWiring } from './studio-wiring.ts';
import { type HostedMastra, specRunWorkflows } from './spec-run-workflow.ts';
import { localRunHost } from './local-run-wiring.ts';
import { homeOf } from './home-folder.ts';

export type StudioParts = {
  readonly objects: ClaimObjects;
  readonly env: NodeJS.ProcessEnv;
  readonly meter: import('../../bridges/trace-export/index.ts').SpanMeter;
  readonly wiringOf?: typeof studioWiring;
};

export async function studioMastra({ objects, env, meter, wiringOf = studioWiring }: StudioParts): Promise<HostedMastra> {
  const { loadConfiguration } = await import('../../adapters/settings-files/index.ts');
  const { configuredSecretSource, STUDIO_TOKEN_NAME, secretNames } = await import('../../adapters/secret-store/index.ts');
  const { preparedStateFolder } = await import('../../adapters/execution-store-database/index.ts');
  const { workflowCollector } = await import('../../bridges/trace-export/index.ts');
  const { collectedWorkflow, hostMastra, studioServer, useHost } = await import('../../bridges/workflow-host/index.ts');
  const home = homeOf(env);
  const cwd = repositoryPath(env);
  const places = runStatePlaces(home);
  preparedStateFolder(places.folder);
  const { configuration } = loadConfiguration({ home, cwd, env });
  const secrets = configuredSecretSource({ env, home, kind: configuration.secrets.source });
  const studioToken = await secrets.secret(STUDIO_TOKEN_NAME);
  const wired = await wiringOf(objects, env, cwd, meter.record);
  wired.redactor.remember(STUDIO_TOKEN_NAME, studioToken);
  const collector = await workflowCollector(configuration.telemetry, wired.redactor, secrets, collectedWorkflow);
  const mastra = hostMastra(places.storeUrl, await specRunWorkflows(), {
    observabilityFile: observabilityFileBeside(places.storeUrl),
    server: studioServer(studioToken),
    secretNames: secretNames(configuration),
    redactor: wired.redactor,
    meter,
    ...(collector ? { collector } : {}),
  });
  useHost(async () => localRunHost(wired));
  return mastra;
}
