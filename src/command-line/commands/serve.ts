import { serveRuns } from '../start-up/serve.root.ts';
import { type CliCommand, type CliCommandSpec, UsageError } from './cli-command.ts';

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
    return serveRuns(deps);
  },
};
