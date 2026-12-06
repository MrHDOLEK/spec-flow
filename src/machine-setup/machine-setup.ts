import { apmPart } from './apm-install.ts';
import { codexSkillPart } from './codex-skill.ts';
import type { MachineContext } from './machine-context.ts';
import { claudePart, managedSettingsPart, nodePart, secretsPart, terminalHostsPart } from './machine-reports.ts';
import { notesPart } from './obsidian-vault.ts';
import { previewPart } from './preview-install.ts';
import { launcherPart, mcpPart } from './session-registration.ts';
import { type PartState, type SetupPart, wanting } from './setup-part.ts';
import { configurationPart, herdrTemplatePart } from './user-files.ts';
import { errorText } from '../error-text/error-text.ts';

export type InstallOptions = { check: boolean; previewInstall?: string };

function checkOnly(part: SetupPart): SetupPart {
  return { name: part.name, check: part.check };
}

export function setupParts(options: InstallOptions): SetupPart[] {
  const beforeMerge = options.previewInstall !== undefined;
  return [
    nodePart,
    claudePart,
    previewPart(options.previewInstall),
    configurationPart,
    secretsPart,
    notesPart,
    apmPart,
    beforeMerge ? checkOnly(launcherPart) : launcherPart,
    beforeMerge ? checkOnly(mcpPart) : mcpPart,
    herdrTemplatePart,
    beforeMerge ? checkOnly(codexSkillPart) : codexSkillPart,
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
  for (const part of setupParts(options)) {
    const state = partState(context, part, options.check);
    context.print(`${part.name}: ${state.text}`);
    complete &&= state.ok;
  }
  return complete;
}
