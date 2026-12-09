import { SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { observabilityFileBeside } from '../../core/process-engine/api/index.ts';
import { RemoteOwnerTerminal } from '../run-server-routes/index.ts';
import { EXIT } from '../views/index.ts';
import { homeOf } from './home-folder.ts';
import { type ProcessObjects, processObjects } from './process-objects.ts';
import { installHangup } from './process-signals.ts';
import { ServeRefused, startRunServer } from './run-server.root.ts';

export type ServeParts = {
  env: Record<string, string | undefined>;
  cwd: string;
  print(line: string): void;
  warn(line: string): void;
};

export type ServedRunsPlace = { home: string; cwd: string; env: Record<string, string | undefined>; questionMinutes: number };

export async function servedRuns(objects: ProcessObjects, place: ServedRunsPlace) {
  const { ActorProcesses } = await import('../../adapters/coding-agent/index.ts');
  const { ActorSshAgents } = await import('../../adapters/key-agent/index.ts');
  const { absentLineChannel } = await import('../../bridges/terminal-view/index.ts');
  const { processWiring } = await import('./process-wiring.root.ts');
  const { hostedWorkflows } = await import('../../bridges/workflow-host/index.ts');
  const { LOCAL_SCOPES } = await import('./local-run-wiring.ts');
  const redactor = new SecretRedactor();
  const wiring = await processWiring({ objects, redactor, terminal: absentLineChannel(redactor), home: place.home, cwd: place.cwd, env: place.env, print: () => {} });
  const { questionMinutes } = place;
  const served = hostedWorkflows({
    scopes: LOCAL_SCOPES,
    registry: objects.registry,
    humanChannels: (specId) => new RemoteOwnerTerminal({ specId, questionMinutes }),
    parts: (specId) => ({ sshAgents: new ActorSshAgents({ stateFolder: wiring.stateFolder, specId }), processes: new ActorProcesses() }),
  });
  return { wiring, served };
}

export async function serveRuns(parts: ServeParts): Promise<number> {
  const home = homeOf(parts.env);
  const { loadConfiguration } = await import('../../adapters/settings-files/index.ts');
  const { configuredSecretSource } = await import('../../adapters/secret-store/index.ts');
  const { checkInstalledCli } = await import('../../adapters/coding-agent/index.ts');
  const { SERVE_TOKEN_NAME } = await import('../../adapters/run-server-client/index.ts');
  const { configuration } = loadConfiguration({ home, cwd: parts.cwd, env: parts.env });
  const objects = processObjects();
  const { wiring, served } = await servedRuns(objects, { home, cwd: parts.cwd, env: parts.env, questionMinutes: configuration.serve.answerWaitMinutes });
  const verdict = await checkInstalledCli(wiring.claudePath);
  if (verdict.kind === 'refused') {
    parts.warn(verdict.message);
    return EXIT.failed;
  }
  if (verdict.kind === 'warning') parts.warn(verdict.message);
  const secrets = configuredSecretSource({ env: parts.env, home, kind: configuration.secrets.source });
  const token = await secrets.secret(SERVE_TOKEN_NAME);
  const { host, port } = configuration.serve;
  try {
    const server = await objects.load(
      () =>
        startRunServer({
          token,
          host,
          port,
          storeUrl: wiring.storeUrl,
          observabilityFile: observabilityFileBeside(wiring.storeUrl),
          store: wiring.store,
          secretNames: wiring.secretNames,
          wiring,
          served,
          redactor: wiring.redactor,
          home,
          telemetry: configuration.telemetry,
          secrets,
        }),
      (started) => started.close(),
    );
    parts.print(`spec-run serve: listening on ${server.url}`);
    const code = await new Promise<number>((resolve) => {
      installHangup(served.exitOnHangup(resolve, objects.clock));
    });
    await objects.close();
    return code;
  } catch (error) {
    if (!(error instanceof ServeRefused)) throw error;
    parts.warn(error.message);
    return EXIT.failed;
  }
}
