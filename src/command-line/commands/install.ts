import { parsedArguments } from '#lib/command-help';
import { ACTOR_MARKER_NAME } from '#processes/spec-flow/api';
import { type CliCommand, type CliCommandSpec, EXIT } from './cli-command.ts';

const spec: CliCommandSpec = {
  name: 'install',
  group: 'Set up',
  headline: 'Set up or check the machine.',
  description:
    'Sets up each part of the machine that is missing, such as Node through nvm, the packages and the notes vault. Then it stops the leftover processes of dead runs, such as their ssh-agents. Open Obsidian once before the install.',
  options: [
    { name: 'check', type: 'boolean', default: false, description: 'Report each part of the setup and each leftover process, and change nothing. Exit 1 when a part is missing or a leftover process lives.' },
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
    const complete = await deps.installMachine({ check: parsed.flag('check') === true });
    return complete ? EXIT.done : EXIT.failed;
  },
};
