import { type Redactor, SecretRedactor } from '../../lib/secret-redaction/index.ts';
import { EXIT } from '../views/index.ts';
import { homeOf } from './notes-backends.ts';
import { SERVER_PATHS } from './run-server.root.ts';

function runServerClient() {
  return import('../../adapters/run-server-client/index.ts');
}

type RunServerClient = Awaited<ReturnType<typeof runServerClient>>;
type StartRequest = Parameters<InstanceType<RunServerClient['RunClient']>['start']>[0];
type ViewFactory = Parameters<RunServerClient['attachRun']>[0]['view'];

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

export type AttachPlace = { specId: string; url?: string | undefined; start?: StartRequest };

export type AttachParts = { env: Record<string, string | undefined>; cwd: string; warn(line: string): void };

export type ViewChoice = (redactor: Redactor) => Promise<ViewFactory>;

export async function attachToServer(place: AttachPlace, parts: AttachParts, view: ViewChoice): Promise<number> {
  const home = homeOf(parts.env);
  const { loadConfiguration } = await import('../../adapters/settings-files/index.ts');
  const { configuredSecretSource } = await import('../../adapters/secret-store/index.ts');
  const { attachRun, RunClient, SERVE_TOKEN_NAME, ServerRefused, serverUrl } = await runServerClient();
  const { configuration } = loadConfiguration({ home, cwd: parts.cwd, env: parts.env });
  const url = place.url ?? serverUrl(configuration.serve.host, configuration.serve.port);
  const token = await configuredSecretSource({ env: parts.env, home, kind: configuration.secrets.source }).secret(SERVE_TOKEN_NAME);
  const redactor = new SecretRedactor();
  redactor.remember(SERVE_TOKEN_NAME, token);
  const stop = new AbortController();
  const listener = () => stop.abort();
  for (const signal of STOP_SIGNALS) process.once(signal, listener);
  try {
    const client = new RunClient({ url, token, specId: place.specId, paths: SERVER_PATHS });
    await attachRun({ client, view: await view(redactor), signal: stop.signal, ...(place.start ? { start: place.start } : {}) });
    return EXIT.done;
  } catch (error) {
    if (!(error instanceof ServerRefused)) throw error;
    parts.warn(error.message);
    return EXIT.failed;
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, listener);
  }
}
