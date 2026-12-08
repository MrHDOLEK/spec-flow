import { homedir } from 'node:os';
import { parsedArguments } from '../lib/command-help/index.ts';
import type { RunRequestBody } from '../core/process-engine/values/index.ts';
import type { ExecutionViewFactory } from '../core/process-engine/io/index.ts';
import type { Redactor } from '../lib/secret-redaction/index.ts';
import { type CliCommand, type CliCommandSpec, type CliDeps, EXIT } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

type ViewChoice = (deps: CliDeps, redactor: Redactor) => Promise<ExecutionViewFactory>;

async function shownView(deps: CliDeps, redactor: Redactor): Promise<ExecutionViewFactory> {
  if (!process.stdout.isTTY) {
    const { lineView } = await import('../bridges/terminal-view/index.ts');
    return lineView(deps.print);
  }
  const { terminalView } = await import('../run-view/terminal-view.ts');
  return terminalView({ promptLine: true, redactor });
}

export type AttachPlace = { specId: string; url?: string | undefined; start?: RunRequestBody };

export async function attachTo(place: AttachPlace, deps: CliDeps, view: ViewChoice = shownView): Promise<number> {
  const home = deps.env.HOME || homedir();
  const { loadConfiguration } = await import('../adapters/settings-files/index.ts');
  const { configuredSecretSource } = await import('../adapters/secret-store/index.ts');
  const { SecretRedactor } = await import('../lib/secret-redaction/index.ts');
  const { SERVE_TOKEN_NAME } = await import('../run-server/run-server.ts');
  const { serverUrl } = await import('../run-server/local-hosts.ts');
  const { attachRun, RunClient, ServerRefused } = await import('../run-server/run-client.ts');
  const { configuration } = loadConfiguration({ home, cwd: deps.cwd, env: deps.env });
  const url = place.url ?? serverUrl(configuration.serve.host, configuration.serve.port);
  const token = await configuredSecretSource({ env: deps.env, home, cwd: deps.cwd }).secret(SERVE_TOKEN_NAME);
  const redactor = new SecretRedactor();
  redactor.remember(SERVE_TOKEN_NAME, token);
  const stop = new AbortController();
  const listener = () => stop.abort();
  for (const signal of STOP_SIGNALS) process.once(signal, listener);
  try {
    const client = new RunClient({ url, token, specId: place.specId });
    await attachRun({ client, view: await view(deps, redactor), signal: stop.signal, ...(place.start ? { start: place.start } : {}) });
    return EXIT.done;
  } catch (error) {
    if (!(error instanceof ServerRefused)) throw error;
    deps.warn(error.message);
    return EXIT.failed;
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, listener);
  }
}

const spec: CliCommandSpec = {
  name: 'attach',
  group: 'Server and sessions',
  headline: 'Follow a spec that runs under serve, and answer its prompts.',
  description: 'Connects to the run server, shows the run of one spec and takes your answers to its questions and permissions. It opens no panels.',
  arguments: [{ name: 'ID', description: 'The spec ID, such as AG-9.', required: true }],
  options: [{ name: 'url', type: 'string', value: 'url', description: 'The URL of the run server. Without it, the URL comes from serve.host and serve.port.' }],
  examples: [
    { command: 'spec-run attach AG-9', description: 'Follow AG-9 on the local run server.' },
    { command: 'spec-run attach AG-9 --url http://127.0.0.1:4112', description: 'Follow AG-9 on the run server at this URL.' },
  ],
};

async function attach(view: ViewChoice, args: string[], deps: CliDeps): Promise<number> {
  const parsed = parsedArguments(spec, args);
  const specId = formedId(oneId(parsed.positionals, 'attach'), 'attach');
  return attachTo({ specId, url: parsed.text('url') }, deps, view);
}

export const command: CliCommand = {
  spec,
  run: (args, deps) => attach(shownView, args, deps),
};
