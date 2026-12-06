import { parseArgs } from 'node:util';
import { ACTOR_MARKER_NAME } from '../flow-contracts/actor-environment.ts';
import { processMachineContext } from '../machine-setup/machine-context.ts';
import { installMachine } from '../machine-setup/machine-setup.ts';
import { previewScript } from '../machine-setup/preview-install.ts';
import { type CliCommand, EXIT } from './cli-command.ts';

export const command: CliCommand = {
  usage: ['install [--check]', 'install --uninstall-nvm'],
  run: async (args, deps) => {
    const { values } = parseArgs({
      args,
      options: { check: { type: 'boolean', default: false }, 'uninstall-nvm': { type: 'boolean', default: false } },
      allowPositionals: false,
    });
    if (values['uninstall-nvm']) {
      deps.warn('install --uninstall-nvm runs in the launcher before Node starts: run spec-run install --uninstall-nvm');
      return EXIT.usage;
    }
    const actor = deps.env[ACTOR_MARKER_NAME];
    if (actor) {
      deps.warn(`install: refused inside an actor (${ACTOR_MARKER_NAME}=${actor})`);
      return EXIT.failed;
    }
    const context = processMachineContext(deps.env, deps.print);
    const complete = installMachine(context, { check: values.check, previewInstall: previewScript(context.repository) });
    return complete ? EXIT.done : EXIT.failed;
  },
};
