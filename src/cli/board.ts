import type { BoardAction } from '../flow-contracts/flow-parts.ts';
import { type CliCommand, EXIT, UsageError } from './cli-command.ts';

const BOARD_ACTIONS: BoardAction[] = ['init', 'sync', 'show'];

export const command: CliCommand = {
  usage: ['board init | sync | show'],
  run: async (args, deps) => {
    const [action, ...extra] = args;
    const known = BOARD_ACTIONS.find((name) => name === action);
    if (!known || extra.length > 0) throw new UsageError('board takes init, sync or show');
    deps.print(await deps.flow.board(known));
    return EXIT.done;
  },
};
