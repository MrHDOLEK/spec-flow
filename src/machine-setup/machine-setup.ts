import { apmPart } from './apm-install.ts';
import { browserPart } from './browser-install.ts';
import { carriedSkillPart } from './carried-skill.ts';
import { codexSkillPart } from './codex-skill.ts';
import type { MachineContext } from './machine-context.ts';
import { claudePart, managedSettingsPart, nodePart, secretsPart, terminalHostsPart } from './machine-reports.ts';
import { machinePlacesPart } from './machine-places-part.ts';
import { notesPart } from './obsidian-vault.ts';
import { launcherPart, mcpPart } from './session-registration.ts';
import { type PartState, type SetupPart, wanting } from './setup-part.ts';
import { configurationPart, herdrTemplatePart } from './user-files.ts';
import { errorText } from '#lib/error-text';

export type InstallOptions = { check: boolean };

export function setupParts(): SetupPart[] {
  return [
    nodePart,
    configurationPart,
    machinePlacesPart,
    claudePart,
    secretsPart,
    notesPart,
    apmPart,
    carriedSkillPart,
    browserPart,
    launcherPart,
    mcpPart,
    herdrTemplatePart,
    codexSkillPart,
    managedSettingsPart,
    terminalHostsPart,
  ];
}

function partState(context: MachineContext, part: SetupPart, check: boolean): PartState {
  try {
    const found = part.check(context);
    return check || !part.install ? found : part.install(context, found);
  } catch (error) {
    return wanting(`failed: ${errorText(error)}`);
  }
}

export function installMachine(context: MachineContext, options: InstallOptions): boolean {
  let complete = true;
  for (const part of setupParts()) {
    const state = partState(context, part, options.check);
    context.print(`${part.name}: ${state.text}`);
    complete &&= state.ok;
  }
  return complete;
}
