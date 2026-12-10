import type { BoardAction } from '#processes/spec-flow/api';
import { type CliCommand, type CliCommandSpec, EXIT, UsageError } from './cli-command.ts';
import { hookFilled } from './project-hook-round.ts';

const BOARD_ACTIONS: BoardAction[] = ['init', 'sync', 'show'];

const spec: CliCommandSpec = {
  name: 'board',
  group: 'Board and notes',
  headline: 'Make, sync or show the board in the vault.',
  description: 'The board in the vault holds one card per spec. Each command works on the board of this repository.',
  subcommands: [
    {
      name: 'init',
      headline: "Make the board and the repository's project hook.",
      description: 'Makes Boards/Pipeline.md in the vault and the project hook docs/specs/README.md in this repository.',
      examples: [{ command: 'spec-run board init', description: 'Prepare this repository for the flow.' }],
    },
    {
      name: 'sync',
      headline: "Rebuild this repository's cards from its spec files.",
      description: 'Rebuilds the card of each spec of this repository from its spec file.',
      examples: [{ command: 'spec-run board sync', description: 'Rebuild the cards of this repository.' }],
    },
    {
      name: 'show',
      headline: 'Print the board.',
      description: 'Prints each column of the board with its cards.',
      examples: [{ command: 'spec-run board show', description: 'Print the board.' }],
    },
  ],
  examples: [{ command: 'spec-run board sync && spec-run board show', description: 'Rebuild the cards, then print the board.' }],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const [action, ...extra] = args;
    const known = BOARD_ACTIONS.find((name) => name === action);
    if (!known || extra.length > 0) throw new UsageError('board takes init, sync or show');
    if (known !== 'init') {
      deps.print(await deps.flow.board(known));
      return EXIT.done;
    }
    const terminal = (await deps.ownerTerminal()).present;
    deps.print(await deps.flow.board(known, { hookNotice: !terminal }));
    const round = await deps.flow.projectHook();
    if (round === undefined || !terminal) return EXIT.done;
    const refused = await hookFilled(deps, round);
    if (refused !== undefined) deps.warn(refused);
    return EXIT.done;
  },
};
