import { parsedArguments } from '../../lib/command-help/index.ts';
import { ACTOR_MARKER_NAME } from '../../processes/spec-flow/api/index.ts';
import { processMachineContext } from '../../machine-setup/machine-context.ts';
import { installMachine } from '../../machine-setup/machine-setup.ts';
import { type CliCommand, type CliCommandSpec, EXIT } from './cli-command.ts';
import { homeOf } from '../start-up/index.ts';

const spec: CliCommandSpec = {
  name: 'install',
  group: 'Set up',
  headline: 'Set up or check the machine.',
  description:
    'Sets up each part of the machine that is missing, such as Node through nvm, the packages and the notes vault. Open Obsidian once before the install.',
  options: [
    { name: 'check', type: 'boolean', default: false, description: 'Report each part of the setup and change nothing.' },
    { name: 'uninstall-nvm', type: 'boolean', default: false, description: 'Remove nvm, if install put it there. The launcher runs it before Node starts.' },
  ],
  examples: [
    { command: 'spec-run install', description: 'Set up the machine.' },
    { command: 'spec-run install --check', description: 'Check the setup and change nothing.' },
  ],
};

export const command: CliCommand = {
  spec,
  run: async (args, deps) => {
    const parsed = parsedArguments(spec, args);
    if (parsed.flag('uninstall-nvm')) {
      deps.warn('install --uninstall-nvm runs in the launcher before Node starts: run spec-run install --uninstall-nvm');
      return EXIT.usage;
    }
    const actor = deps.env[ACTOR_MARKER_NAME];
    if (actor) {
      deps.warn(`install: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
      return EXIT.failed;
    }
    const context = processMachineContext(deps.env, deps.print, homeOf(deps.env));
    const complete = installMachine(context, { check: parsed.flag('check') === true });
    return complete ? EXIT.done : EXIT.failed;
  },
};
