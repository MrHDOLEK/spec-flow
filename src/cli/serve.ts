import { homedir } from 'node:os';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT, UsageError } from './cli-command.ts';

async function serve(deps: CliDeps): Promise<number> {
  const home = deps.env.HOME || homedir();
  const { loadConfiguration } = await import('../run-configuration/run-configuration.ts');
  const { configuredSecretSource } = await import('../secret-source/configured-secrets.ts');
  const { checkInstalledCli } = await import('../actor-launch/cli-version.ts');
  const { ActorSshAgents } = await import('../actor-ssh-agent/actor-ssh-agent.ts');
  const { absentTerminal } = await import('../owner-prompts/owner-terminal.ts');
  const { installHangup, serveHangup } = await import('../owner-prompts/hangup.ts');
  const { processWiring } = await import('../mastra/run-wiring.ts');
  const { SERVE_TOKEN_NAME, ServeRefused, startRunServer } = await import('../run-server/run-server.ts');
  const { ServedRuns } = await import('../run-server/served-runs.ts');
  const { configuration } = loadConfiguration({ home, cwd: deps.cwd, env: deps.env });
  const { SecretRedactor } = await import('../secret-redaction/secret-redaction.ts');
  const redactor = new SecretRedactor();
  const wiring = processWiring({ redactor, terminal: absentTerminal(redactor), home, cwd: deps.cwd, env: deps.env, print: () => {} });
  const verdict = await checkInstalledCli(wiring.claudePath);
  if (verdict.kind === 'refused') {
    deps.warn(verdict.message);
    return EXIT.failed;
  }
  if (verdict.kind === 'warning') deps.warn(verdict.message);
  const secrets = configuredSecretSource({ env: deps.env, home, cwd: deps.cwd });
  const token = await secrets.secret(SERVE_TOKEN_NAME);
  const served = new ServedRuns({
    questionMinutes: configuration.serve.answerWaitMinutes,
    sshAgents: (specId) => new ActorSshAgents({ stateFolder: wiring.stateFolder, specId }),
  });
  const { host, port } = configuration.serve;
  try {
    const server = await startRunServer({
      token,
      host,
      port,
      storeUrl: wiring.storeUrl,
      store: wiring.store,
      secretNames: wiring.secretNames,
      wiring,
      served,
      redactor: wiring.redactor,
      home,
      telemetry: configuration.telemetry,
      secrets,
    });
    deps.print(`spec-run serve: listening on ${server.url}`);
    const code = await new Promise<number>((resolve) => {
      installHangup(serveHangup(() => served.hangups(), resolve));
    });
    await server.close();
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
  summary: 'Start the run server.',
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
