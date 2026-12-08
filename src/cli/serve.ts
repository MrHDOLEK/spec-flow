import { homedir } from 'node:os';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

async function serve(deps: CliDeps): Promise<number> {
  const home = deps.env.HOME || homedir();
  const { loadConfiguration } = await import('../adapters/settings-files/index.ts');
  const { configuredSecretSource } = await import('../adapters/secret-store/index.ts');
  const { checkInstalledCli } = await import('../adapters/coding-agent/index.ts');
  const { ActorSshAgents } = await import('../adapters/key-agent/index.ts');
  const { absentLineChannel } = await import('../bridges/terminal-view/index.ts');
  const { serveHangup } = await import('../core/process-engine/runtime/index.ts');
  const { installHangup, processObjects } = await import('../command-line/start-up/index.ts');
  const { processWiring } = await import('../mastra/run-wiring.ts');
  const { SERVE_TOKEN_NAME, ServeRefused, startRunServer } = await import('../run-server/run-server.ts');
  const { ServedRuns } = await import('../run-server/served-runs.ts');
  const { RemoteOwnerTerminal } = await import('../owner-prompts/remote-owner.ts');
  const { observabilityFileBeside } = await import('../mastra/store-path.ts');
  const { configuration } = loadConfiguration({ home, cwd: deps.cwd, env: deps.env });
  const { SecretRedactor } = await import('../lib/secret-redaction/index.ts');
  const redactor = new SecretRedactor();
  const wiring = processWiring({ redactor, terminal: absentLineChannel(redactor), home, cwd: deps.cwd, env: deps.env, print: () => {} });
  const verdict = await checkInstalledCli(wiring.claudePath);
  if (verdict.kind === 'refused') {
    deps.warn(verdict.message);
    return EXIT.failed;
  }
  if (verdict.kind === 'warning') deps.warn(verdict.message);
  const secrets = configuredSecretSource({ env: deps.env, home, cwd: deps.cwd });
  const token = await secrets.secret(SERVE_TOKEN_NAME);
  const questionMinutes = configuration.serve.answerWaitMinutes;
  const objects = processObjects();
  const served = new ServedRuns({
    registry: objects.registry,
    humanChannels: (specId) => new RemoteOwnerTerminal({ specId, questionMinutes }),
    sshAgents: (specId) => new ActorSshAgents({ stateFolder: wiring.stateFolder, specId }),
  });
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
    deps.print(`spec-run serve: listening on ${server.url}`);
    const code = await new Promise<number>((resolve) => {
      installHangup(serveHangup(() => served.hangups(), resolve, objects.clock));
    });
    await objects.close();
    return code;
  } catch (error) {
    if (!(error instanceof ServeRefused)) throw error;
    deps.warn(error.message);
    return EXIT.failed;
  }
}

const spec: CliCommandSpec = {
  name: 'serve',
  group: 'Server and sessions',
  headline: 'Start the run server.',
  description:
    'Starts the run server on serve.host and serve.port, by default 127.0.0.1:4112. Every route but GET /health needs the serve token. start --server and attach reach the runs through it.',
  examples: [{ command: 'spec-run serve', description: 'Start the run server in this terminal.' }],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    if (args.length > 0) throw new UsageError('serve takes no arguments');
    return serve(deps);
  },
};
