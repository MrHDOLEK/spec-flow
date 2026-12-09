import { type CliCommand, type CliCommandSpec, UsageError } from './cli-command.ts';

const spec: CliCommandSpec = {
  name: 'mcp',
  group: 'Server and sessions',
  headline: 'Serve the session server over stdio.',
  description:
    "Serves the operations of the flow over stdio, for a Claude Code session or Codex. Inside an actor process it exits with: inside a run, use the run's tools.",
  examples: [{ command: 'claude mcp add spec-run -- spec-run mcp', description: 'Add the session server to Claude Code.' }],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    if (args.length > 0) throw new UsageError('mcp takes no arguments');
    return deps.serveSession();
  },
};
