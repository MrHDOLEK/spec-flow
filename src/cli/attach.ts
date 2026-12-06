import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import type { RunRequestBody } from '../flow-contracts/remote-owner.ts';
import type { RunViewFactory } from '../flow-contracts/run-view.ts';
import type { Redactor } from '../flow-contracts/secret-redactor.ts';
import { type CliCommand, type CliDeps, EXIT } from './cli-command.ts';
import { formedId, oneId } from './spec-id-argument.ts';

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

type ViewChoice = (deps: CliDeps, redactor: Redactor) => Promise<RunViewFactory>;

async function shownView(deps: CliDeps, redactor: Redactor): Promise<RunViewFactory> {
  if (!process.stdout.isTTY) {
    const { lineView } = await import('../run-view/line-view.ts');
    return lineView(deps.print);
  }
  const { terminalView } = await import('../run-view/terminal-view.ts');
  return terminalView({ promptLine: true, redactor });
}

export type AttachPlace = { specId: string; url?: string | undefined; start?: RunRequestBody };

export async function attachTo(place: AttachPlace, deps: CliDeps, view: ViewChoice = shownView): Promise<number> {
  const home = deps.env.HOME || homedir();
  const { loadConfiguration } = await import('../run-configuration/run-configuration.ts');
  const { configuredSecretSource } = await import('../secret-source/configured-secrets.ts');
  const { SecretRedactor } = await import('../secret-redaction/secret-redaction.ts');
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

async function attach(view: ViewChoice, args: string[], deps: CliDeps): Promise<number> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { url: { type: 'string' } } });
  const specId = formedId(oneId(positionals, 'attach'), 'attach');
  return attachTo({ specId, url: values.url }, deps, view);
}

export const command: CliCommand = {
  usage: ['attach <ID> [--url <url>]'],
  run: (args, deps) => attach(shownView, args, deps),
};
